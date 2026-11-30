//! The Archilog query language: lexer, parser, resolver. See `ast.rs` for the syntax.

pub mod ast;
pub mod parser;
pub mod resolve;

pub use ast::*;
pub use parser::parse;
pub use resolve::resolve;

/// Parse and resolve in one step.
pub fn compile(input: &str, facets: &dyn FacetLookup) -> Result<Query, QueryError> {
    let raw = parse(input)?;
    resolve(&raw, facets)
}
