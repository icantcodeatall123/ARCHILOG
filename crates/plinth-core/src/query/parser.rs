//! Hand-written parser: query text to [`RawQuery`]. The syntax is described in `ast.rs`.
//!
//! Informal grammar (`ws` is any Unicode whitespace):
//!
//! ```text
//! query  = ws* (clause (ws+ clause)*)? ws*
//! clause = "-"? (quoted | field | word)        a lone "-" is an error
//! field  = name ":" group ("+" group)*         each group is its own clause: `a+b` is a AND b
//! group  = value ("," value)*                  no spaces around commas or pluses
//! name   = [A-Za-z] [A-Za-z0-9_-]*             lowercased
//! value  = quoted | bare
//! bare   = a run of characters up to ws, "," or "+"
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
        clauses.extend(parser.clause()?);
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

    /// One clause as typed. A field with `+` (`element:arch+ceiling`) gives one clause per group,
    /// all with the same field and sign: both must match.
    fn clause(&mut self) -> Result<Vec<RawClause>, QueryError> {
        let start = self.pos;
        let negated = self.peek() == Some('-');
        if negated {
            self.pos += 1;
            if self.at_clause_end() {
                return Err(error("Nothing to exclude after `-`", start, start + 1));
            }
        }

        let kinds = if self.peek() == Some('"') {
            let text = self.quoted()?.to_owned();
            self.expect_end_after_quote(false)?;
            vec![RawClauseKind::Text { text, quoted: true }]
        } else if let Some(colon) = self.field_colon() {
            self.field(colon)?
        } else {
            let text = self.take_until(char::is_whitespace).to_owned();
            vec![RawClauseKind::Text {
                text,
                quoted: false,
            }]
        };

        // One clause covers what was typed. With `+` groups, the first clause runs from the
        // start (sign and field name included) to the end of its group, and each later one
        // covers its own group, so spans stay in order and never overlap.
        let end = self.pos;
        Ok(kinds
            .into_iter()
            .enumerate()
            .map(|(i, kind)| {
                let span = match &kind {
                    RawClauseKind::Field { values, .. } if !values.is_empty() => {
                        let from = if i == 0 {
                            start
                        } else {
                            values[0].span.start as usize
                        };
                        Span::new(from, values[values.len() - 1].span.end as usize)
                    }
                    _ => Span::new(start, end),
                };
                RawClause {
                    negated,
                    kind,
                    span,
                }
            })
            .collect())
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

    fn field(&mut self, colon: usize) -> Result<Vec<RawClauseKind>, QueryError> {
        let name_start = self.pos;
        let name = self.src[name_start..colon].to_ascii_lowercase();
        self.pos = colon + 1;

        // Groups joined by `+` (AND); inside a group, values joined by `,` (OR).
        let mut groups = Vec::new();
        let mut values = Vec::new();
        let mut after = None;
        loop {
            values.push(self.value(&name, after)?);
            match self.peek() {
                Some(',') => after = Some(','),
                Some('+') => {
                    after = Some('+');
                    groups.push(std::mem::take(&mut values));
                }
                // `value` only returns at a separator or at the end of the clause.
                _ => break,
            }
            self.pos += 1;
        }
        groups.push(values);

        Ok(groups
            .into_iter()
            .map(|values| RawClauseKind::Field {
                name: name.clone(),
                name_span: Span::new(name_start, colon),
                values,
            })
            .collect())
    }

    /// Parse one field value at the cursor. `after` is the separator just consumed (`,` or `+`),
    /// or None for the first value.
    fn value(&mut self, field: &str, after: Option<char>) -> Result<RawValue, QueryError> {
        let start = self.pos;
        let first = after.is_none();
        let name = |c: char| if c == '+' { "plus" } else { "comma" };
        match self.peek() {
            Some(c @ (',' | '+')) => {
                let message = match after {
                    None => format!("Missing value before the {} in `{field}:`", name(c)),
                    Some(a) if a == c && c == ',' => {
                        format!("Missing value between commas in `{field}:`")
                    }
                    Some(a) if a == c => format!("Missing value between pluses in `{field}:`"),
                    Some(a) => format!(
                        "Missing value between the {} and the {} in `{field}:`",
                        name(a),
                        name(c)
                    ),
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
                    .take_until(|c| c.is_whitespace() || c == ',' || c == '+')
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
            // Not first, so the byte before the cursor is the separator just consumed.
            _ => Err(error(
                format!(
                    "Missing value after the {} in `{field}:`",
                    name(after.unwrap_or(','))
                ),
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

    /// After a closing quote the clause must end (or, inside a field, a comma or plus may follow).
    fn expect_end_after_quote(&self, in_field: bool) -> Result<(), QueryError> {
        match self.peek() {
            None => Ok(()),
            Some(c) if c.is_whitespace() || (in_field && (c == ',' || c == '+')) => Ok(()),
            Some(c) => {
                let expected = if in_field {
                    "a space, comma, or plus"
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
