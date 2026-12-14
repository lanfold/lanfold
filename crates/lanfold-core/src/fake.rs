//! A fake backend for tests of the engine, the agent and the web server: it
//! keeps the "system" state in memory, records every call, and can be told to
//! fail at any step. (Every backend trait has a fake, brief §13.)

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde_json::Value;

use crate::apply::{Applier, BoxFuture};

/// Calls in order, as `category:step`, shared by all fakes of a test.
#[derive(Debug, Clone, Default)]
pub struct Log(Arc<Mutex<Vec<String>>>);

impl Log {
    pub fn entries(&self) -> Vec<String> {
        lock(&self.0).clone()
    }

    pub fn clear(&self) {
        lock(&self.0).clear();
    }

    fn push(&self, entry: String) {
        lock(&self.0).push(entry);
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Debug, Default, Clone)]
struct Failures {
    validate: Option<String>,
    snapshot: Option<String>,
    apply: Option<String>,
    restore: Option<String>,
    health: Option<String>,
}

#[derive(Debug)]
pub struct FakeApplier {
    category: &'static str,
    log: Log,
    actual: Mutex<Value>,
    failures: Mutex<Failures>,
}

impl FakeApplier {
    /// `initial` is what the "system" looks like before anything is applied.
    pub fn new(category: &'static str, log: &Log, initial: Value) -> Self {
        Self {
            category,
            log: log.clone(),
            actual: Mutex::new(initial),
            failures: Mutex::new(Failures::default()),
        }
    }

    /// What the "system" holds right now.
    pub fn actual(&self) -> Value {
        lock(&self.actual).clone()
    }

    /// Makes the "system" forget what was applied, as a reboot does.
    pub fn reset_to(&self, state: Value) {
        *lock(&self.actual) = state;
    }

    pub fn reject_validation(&self, why: &str) {
        lock(&self.failures).validate = Some(why.to_owned());
    }

    pub fn fail_snapshot(&self, why: &str) {
        lock(&self.failures).snapshot = Some(why.to_owned());
    }

    pub fn fail_apply(&self, why: &str) {
        lock(&self.failures).apply = Some(why.to_owned());
    }

    pub fn fail_restore(&self, why: &str) {
        lock(&self.failures).restore = Some(why.to_owned());
    }

    pub fn fail_health(&self, why: &str) {
        lock(&self.failures).health = Some(why.to_owned());
    }

    pub fn clear_failures(&self) {
        *lock(&self.failures) = Failures::default();
    }

    fn step(&self, name: &str) {
        self.log.push(format!("{}:{name}", self.category));
    }

    fn failure(&self, pick: fn(&Failures) -> &Option<String>) -> Option<String> {
        pick(&lock(&self.failures)).clone()
    }
}

impl Applier for FakeApplier {
    fn category(&self) -> &'static str {
        self.category
    }

    fn validate(&self, _desired: &Value) -> Result<(), String> {
        match self.failure(|f| &f.validate) {
            Some(why) => Err(why),
            None => Ok(()),
        }
    }

    fn describe<'a>(
        &'a self,
        current: Option<&'a Value>,
        desired: &'a Value,
    ) -> BoxFuture<'a, Result<Vec<String>, String>> {
        Box::pin(async move {
            let from = current.map_or_else(|| lock(&self.actual).to_string(), Value::to_string);
            Ok(vec![format!("{}: {from} -> {desired}", self.category)])
        })
    }

    fn snapshot(&self) -> BoxFuture<'_, Result<String, String>> {
        Box::pin(async move {
            self.step("snapshot");
            match self.failure(|f| &f.snapshot) {
                Some(why) => Err(why),
                None => Ok(self.actual().to_string()),
            }
        })
    }

    fn apply<'a>(&'a self, desired: &'a Value) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            self.step("apply");
            // A failing apply is half done: the system changed before it errored.
            *lock(&self.actual) = desired.clone();
            match self.failure(|f| &f.apply) {
                Some(why) => Err(why),
                None => Ok(()),
            }
        })
    }

    fn restore<'a>(&'a self, snapshot: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            self.step("restore");
            if let Some(why) = self.failure(|f| &f.restore) {
                return Err(why);
            }
            *lock(&self.actual) = serde_json::from_str(snapshot).map_err(|e| e.to_string())?;
            Ok(())
        })
    }

    fn health(&self) -> BoxFuture<'_, Result<(), String>> {
        Box::pin(async move {
            self.step("health");
            match self.failure(|f| &f.health) {
                Some(why) => Err(why),
                None => Ok(()),
            }
        })
    }
}
