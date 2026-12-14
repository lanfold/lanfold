//! Reads a firewall configuration (JSON) on stdin and prints the nftables
//! script Lanfold would load. For trying a config by hand, or in tests that
//! need real packets.

use std::io::Read;

use lanfold_proto::firewall::FirewallConfig;

fn main() -> std::process::ExitCode {
    let mut input = String::new();
    if std::io::stdin().read_to_string(&mut input).is_err() {
        eprintln!("cannot read stdin");
        return std::process::ExitCode::FAILURE;
    }
    let cfg: FirewallConfig = match serde_json::from_str(&input) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("not a firewall configuration: {e}");
            return std::process::ExitCode::FAILURE;
        }
    };
    if let Err(e) = cfg.validate() {
        eprintln!("invalid: {e}");
        return std::process::ExitCode::FAILURE;
    }
    print!("{}", lanfold_backend_nft::render(&cfg));
    std::process::ExitCode::SUCCESS
}
