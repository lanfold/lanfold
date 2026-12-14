//! Lanfold web server (non-root): the `/api/v1` HTTP API, sessions and the
//! embedded frontend. It never touches the system itself; it asks the agent.

pub mod agent;
pub mod app;
pub mod assets;
pub mod auth;
pub mod config;
pub mod users;
