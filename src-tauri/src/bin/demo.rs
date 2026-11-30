//! `pnpm demo <small|medium|stress>`: build a synthetic demo library and report scan throughput.

use archilog_app::devtools::{demo, synthetic::Profile};

#[tokio::main]
async fn main() {
    let arg = std::env::args().nth(1).unwrap_or_else(|| "small".into());
    let Some(profile) = Profile::parse(&arg) else {
        eprintln!("usage: demo <small|medium|stress>");
        std::process::exit(2);
    };
    tracing_subscriber::fmt().with_env_filter("warn").init();
    match demo::build(profile).await {
        Ok(report) => {
            let _ = demo::print(&report, profile, &mut std::io::stderr());
        }
        Err(e) => {
            eprintln!("demo failed: {e}");
            std::process::exit(1);
        }
    }
}
