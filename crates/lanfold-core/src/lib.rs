//! Lanfold core: the desired-state store and the apply/rollback engine
//! (brief §7). It knows nothing about nftables or NetworkManager: backends
//! plug in through [`apply::Applier`].

pub mod apply;
pub mod audit;
pub mod cmd;
pub mod fake;
pub mod health;
pub mod store;
pub mod wifi;
