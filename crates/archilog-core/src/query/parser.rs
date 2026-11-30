//! Hand-written parser: query text to [`RawQuery`]. The syntax is described in `ast.rs`.
//!
//! Informal grammar (`ws` is any Unicode whitespace):
//!
//! ```text
//! query  = ws* (clause (ws+ clause)*)? ws*
//! clause = "-"? (quoted | field | word)        a lone "-" is an error
//! field  = name ":" value ("," value)*         no spaces around commas
//! name   = [A-Za-z] [A-Za-z0-9_-]*             lowercased
//! value  = quoted | bare
//! bare   = a run of characters up to ws or ","
//! quoted = '"' [^"]+ '"'                       no escapes, so Windows paths work as typed
//! word   = a run of characters up to ws
//! ```
//!
//! A word whose prefix is not a valid field name (`12:30`) is free text. So is a one-letter name
//! followed by `:\` or `:/` (`D:\foo`), which is a Windows drive path, not a field named `d`.
//!
//! Spans are byte offsets into the input and always lie on char boundaries.

use super::ast::{QueryError, RawClause, RawClauseKind, RawQuery, RawValue, Span};

/// Parse query text into clauses. Empty or whitespace-only input gives zero clauses.
pub fn parse(input: &str) -> Result<RawQuery, QueryError> {
    let mut parser = Parser { src: input, pos: 0 };
    let mut clauses = Vec::new();
    loop {
        parser.skip_whitespace();
        if parser.pos >= input.len() {
            return Ok(RawQuery { clauses });
        }
        clauses.push(parser.clause()?);
    }
}

fn error(message: impl Into<String>, start: usize, end: usize) -> QueryError {
    QueryError {
        message: message.into(),
        span: Span::new(start, end),
    }
}

struct Parser<'a> {
    src: &'a str,
    /// Byte offset of the cursor; always on a char boundary.
    pos: usize,
}

impl<'a> Parser<'a> {
    fn peek(&self) -> Option<char> {
        self.src[self.pos..].chars().next()
    }

    /// True at the end of input or at whitespace, where a clause ends.
    fn at_clause_end(&self) -> bool {
        self.peek().is_none_or(char::is_whitespace)
    }

    fn skip_whitespace(&mut self) {
        while let Some(c) = self.peek().filter(|c| c.is_whitespace()) {
            self.pos += c.len_utf8();
        }
    }

    /// Consume characters up to (not including) the first one matching `stop`, or to the end.
    fn take_until(&mut self, stop: impl Fn(char) -> bool) -> &'a str {
        let rest = &self.src[self.pos..];
        let len = rest.find(stop).unwrap_or(rest.len());
        self.pos += len;
        &rest[..len]
    }

    fn clause(&mut self) -> Result<RawClause, QueryError> {
        let start = self.pos;
        let negated = self.peek() == Some('-');
        if negated {
            self.pos += 1;
            if self.at_clause_end() {
                return Err(error("Nothing to exclude after `-`", start, start + 1));
            }
        }

        let kind = if self.peek() == Some('"') {
            let text = self.quoted()?.to_owned();
            self.expect_end_after_quote(false)?;
            RawClauseKind::Text { text, quoted: true }
        } else if let Some(colon) = self.field_colon() {
            self.field(colon)?
        } else {
            let text = self.take_until(char::is_whitespace).to_owned();
            RawClauseKind::Text {
                text,
                quoted: false,
            }
        };

        Ok(RawClause {
            negated,
            kind,
            span: Span::new(start, self.pos),
        })
    }

    /// If the cursor is at `name:`, return the byte offset of the colon.
    fn field_colon(&self) -> Option<usize> {
        let bytes = self.src.as_bytes();
        let start = self.pos;
        if !bytes.get(start)?.is_ascii_alphabetic() {
            return None;
        }
        let mut colon = start + 1;
        while bytes
            .get(colon)
            .is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-')
        {
            colon += 1;
        }
        if bytes.get(colon) != Some(&b':') {
            return None;
        }
        // `D:\foo` and `D:/foo` are drive paths typed as free text, not a field named `d`.
        if colon == start + 1 && matches!(bytes.get(colon + 1), Some(b'\\' | b'/')) {
            return None;
        }
        Some(colon)
    }

    fn field(&mut self, colon: usize) -> Result<RawClauseKind, QueryError> {
        let name_start = self.pos;
        let name = self.src[name_start..colon].to_ascii_lowercase();
        self.pos = colon + 1;

        let mut values = Vec::new();
        loop {
            values.push(self.value(&name, values.is_empty())?);
            if self.peek() == Some(',') {
                self.pos += 1;
            } else {
                // `value` only returns at a comma or at the end of the clause.
                break;
            }
        }

        Ok(RawClauseKind::Field {
            name,
            name_span: Span::new(name_start, colon),
            values,
        })
    }

    /// Parse one field value at the cursor. `first` is false after a comma.
    fn value(&mut self, field: &str, first: bool) -> Result<RawValue, QueryError> {
        let start = self.pos;
        match self.peek() {
            Some(',') => {
                let message = if first {
                    format!("Missing value before the comma in `{field}:`")
                } else {
                    format!("Missing value between commas in `{field}:`")
                };
                Err(error(message, start, start + 1))
            }
            Some('"') => {
                let text = self.quoted()?.to_owned();
                self.expect_end_after_quote(true)?;
                Ok(RawValue {
                    text,
                    quoted: true,
                    span: Span::new(start, self.pos),
                })
            }
            Some(c) if !c.is_whitespace() => {
                let text = self
                    .take_until(|c| c.is_whitespace() || c == ',')
                    .to_owned();
                Ok(RawValue {
                    text,
                    quoted: false,
                    span: Span::new(start, self.pos),
                })
            }
            // End of input or whitespace where a value should be.
            _ if first => Err(error(
                format!("Missing value after `{field}:`"),
                start,
                start,
            )),
            // Not first, so the byte before the cursor is the comma just consumed.
            _ => Err(error(
                format!("Missing value after the comma in `{field}:`"),
                start - 1,
                start,
            )),
        }
    }

    /// Parse `"..."` at the cursor and return the text between the quotes.
    fn quoted(&mut self) -> Result<&'a str, QueryError> {
        let open = self.pos;
        let inner_start = open + 1;
        let Some(len) = self.src[inner_start..].find('"') else {
            return Err(error("Missing closing quote `\"`", open, self.src.len()));
        };
        let close = inner_start + len;
        self.pos = close + 1;
        let inner = &self.src[inner_start..close];
        if inner.trim().is_empty() {
            let token = &self.src[open..self.pos];
            return Err(error(format!("Empty quotes `{token}`"), open, self.pos));
        }
        Ok(inner)
    }

    /// After a closing quote the clause must end (or, inside a field, a comma may follow).
    fn expect_end_after_quote(&self, in_field: bool) -> Result<(), QueryError> {
        match self.peek() {
            None => Ok(()),
            Some(c) if c.is_whitespace() || (in_field && c == ',') => Ok(()),
            Some(c) => {
                let expected = if in_field {
                    "a space or comma"
                } else {
                    "a space"
                };
                Err(error(
                    format!("Expected {expected} after the closing quote, found `{c}`"),
                    self.pos,
                    self.pos + c.len_utf8(),
                ))
            }
        }
    }
}
