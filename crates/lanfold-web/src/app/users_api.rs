//! `/api/v1/users` and the signed-in user's own password. Changes are made
//! under one lock, refuse to leave the panel without an administrator, and cut
//! the sessions they make stale.

use axum::Extension;
use axum::Json;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use lanfold_proto::api::{
    ApiError, NewUser, PasswordChange, Permission, Role, RolePermissions, UserChange, UserSummary,
    UsersView,
};
use lanfold_proto::time::rfc3339_utc;

use super::{AppState, Failure, audit_now, require, token_of};
use crate::auth::Active;
use crate::users::{UserError, UsersFile, check_password, hash_password};

fn failure(status: StatusCode, code: &str, key: &str, detail: impl Into<String>) -> Failure {
    Failure(status, ApiError::new(code, key).with_detail(detail.into()))
}

/// How a refused user change is told to the browser.
fn user_failure(e: UserError) -> Failure {
    let (status, code, key) = match e {
        UserError::NotFound => (StatusCode::NOT_FOUND, "not_found", "error.not_found"),
        UserError::Exists => (StatusCode::CONFLICT, "user_exists", "error.user_exists"),
        UserError::BadName => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid",
            "error.invalid_username",
        ),
        UserError::WeakPassword => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid",
            "error.weak_password",
        ),
        UserError::LastAdmin => (StatusCode::CONFLICT, "last_admin", "error.last_admin"),
    };
    failure(status, code, key, e.to_string())
}

fn internal(detail: impl Into<String>) -> Failure {
    failure(
        StatusCode::INTERNAL_SERVER_ERROR,
        "users_unreadable",
        "error.agent_unavailable",
        detail,
    )
}

enum Refusal {
    User(UserError),
    Io(std::io::Error),
}

impl From<Refusal> for Failure {
    fn from(r: Refusal) -> Self {
        match r {
            Refusal::User(e) => user_failure(e),
            Refusal::Io(e) => internal(e.to_string()),
        }
    }
}

/// Loads the users file, lets `change` edit it and writes it back, all under
/// the lock that keeps two requests (or a request and a login) from losing
/// each other's edits. Hashing is done before, not in here.
async fn mutate(
    state: &AppState,
    change: impl FnOnce(&mut UsersFile) -> Result<(), UserError> + Send + 'static,
) -> Result<(), Failure> {
    let inner = state.0.clone();
    tokio::task::spawn_blocking(move || -> Result<(), Refusal> {
        let _guard = inner
            .users_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut file = UsersFile::load(&inner.users_file).map_err(Refusal::Io)?;
        change(&mut file).map_err(Refusal::User)?;
        file.save(&inner.users_file).map_err(Refusal::Io)
    })
    .await
    .map_err(|e| internal(e.to_string()))?
    .map_err(Failure::from)
}

async fn hash(password: String) -> Result<String, Failure> {
    tokio::task::spawn_blocking(move || hash_password(&password))
        .await
        .map_err(|e| internal(e.to_string()))?
        .map_err(internal)
}

fn view_of(file: &UsersFile, me: &str) -> UsersView {
    UsersView {
        users: file
            .users
            .iter()
            .map(|u| UserSummary {
                name: u.name.clone(),
                role: u.role,
                last_login: u
                    .last_login_ms
                    .map(|ms| rfc3339_utc(i64::try_from(ms / 1000).unwrap_or(0))),
                is_self: u.name == me,
            })
            .collect(),
        roles: Role::ALL
            .iter()
            .map(|r| RolePermissions {
                role: *r,
                permissions: r.permissions().to_vec(),
            })
            .collect(),
    }
}

fn current_view(state: &AppState, me: &str) -> Result<UsersView, Failure> {
    let file = UsersFile::load(&state.0.users_file).map_err(|e| internal(e.to_string()))?;
    Ok(view_of(&file, me))
}

pub(super) async fn list(
    State(state): State<AppState>,
    Extension(who): Extension<Active>,
) -> Result<Json<UsersView>, Failure> {
    require(&who, Permission::UsersManage)?;
    Ok(Json(current_view(&state, &who.user.name)?))
}

pub(super) async fn create(
    State(state): State<AppState>,
    Extension(who): Extension<Active>,
    Json(new): Json<NewUser>,
) -> Result<Json<UsersView>, Failure> {
    require(&who, Permission::UsersManage)?;
    check_password(&new.password).map_err(user_failure)?;
    if !crate::users::valid_name(&new.name) {
        return Err(user_failure(UserError::BadName));
    }
    let hashed = hash(new.password).await?;
    let (name, role) = (new.name, new.role);
    let n = name.clone();
    let result = mutate(&state, move |f| f.add(&n, role, hashed)).await;
    audit_now(
        &state,
        &who.user.name,
        "user add",
        result.is_ok(),
        format!("{name} ({role:?})"),
    )
    .await;
    result?;
    Ok(Json(current_view(&state, &who.user.name)?))
}

pub(super) async fn change(
    State(state): State<AppState>,
    Extension(who): Extension<Active>,
    headers: HeaderMap,
    Path(name): Path<String>,
    Json(change): Json<UserChange>,
) -> Result<Json<UsersView>, Failure> {
    require(&who, Permission::UsersManage)?;
    if change.role.is_none() && change.password.is_none() {
        return Err(failure(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid",
            "error.invalid_config",
            "nothing to change",
        ));
    }
    let hashed = match change.password {
        Some(p) => {
            check_password(&p).map_err(user_failure)?;
            Some(hash(p).await?)
        }
        None => None,
    };
    let (role, password_changed) = (change.role, hashed.is_some());
    let n = name.clone();
    let result = mutate(&state, move |f| {
        if let Some(r) = role {
            f.set_role(&n, r)?;
        }
        if let Some(h) = hashed {
            f.set_password_hash(&n, h)?;
        }
        Ok(())
    })
    .await;
    let mut what = Vec::new();
    if let Some(r) = role {
        what.push(format!("role {r:?}"));
    }
    if password_changed {
        what.push("password".to_owned());
    }
    audit_now(
        &state,
        &who.user.name,
        "user change",
        result.is_ok(),
        format!("{name}: {}", what.join(", ")),
    )
    .await;
    result?;
    // What the user is signed in as is now stale. Changing your own password
    // keeps the session you made it from; anything else signs the user out.
    match token_of(&headers) {
        Some(t) if name == who.user.name && role.is_none() => {
            state.0.sessions.remove_user_except(&name, &t);
        }
        _ => state.0.sessions.remove_user(&name),
    }
    Ok(Json(current_view(&state, &who.user.name)?))
}

pub(super) async fn remove(
    State(state): State<AppState>,
    Extension(who): Extension<Active>,
    Path(name): Path<String>,
) -> Result<Json<UsersView>, Failure> {
    require(&who, Permission::UsersManage)?;
    if name == who.user.name {
        return Err(failure(
            StatusCode::CONFLICT,
            "self_delete",
            "error.self_delete",
            "you cannot remove your own account",
        ));
    }
    let n = name.clone();
    let result = mutate(&state, move |f| f.remove(&n)).await;
    audit_now(&state, &who.user.name, "user remove", result.is_ok(), &name).await;
    result?;
    state.0.sessions.remove_user(&name);
    Ok(Json(current_view(&state, &who.user.name)?))
}

/// Anyone signed in may change their own password, if they know the current one.
pub(super) async fn change_own_password(
    State(state): State<AppState>,
    Extension(who): Extension<Active>,
    headers: HeaderMap,
    Json(body): Json<PasswordChange>,
) -> Result<Json<serde_json::Value>, Failure> {
    let name = who.user.name.clone();
    if let Err(seconds) = state.0.limiter.check(&name) {
        return Err(Failure(
            StatusCode::TOO_MANY_REQUESTS,
            ApiError::new("locked", "error.locked").with_param("seconds", seconds),
        ));
    }
    check_password(&body.new).map_err(user_failure)?;
    let (path, who_name, current) = (state.0.users_file.clone(), name.clone(), body.current);
    let known = tokio::task::spawn_blocking(move || {
        UsersFile::load(&path).map(|f| f.verify(&who_name, &current).is_some())
    })
    .await
    .map_err(|e| internal(e.to_string()))?
    .map_err(|e| internal(e.to_string()))?;
    if !known {
        // A hijacked session must not be able to guess the password.
        state.0.limiter.failure(&name);
        audit_now(
            &state,
            &name,
            "password change",
            false,
            "wrong current password",
        )
        .await;
        return Err(failure(
            StatusCode::UNPROCESSABLE_ENTITY,
            "wrong_password",
            "error.wrong_password",
            "the current password is wrong",
        ));
    }
    state.0.limiter.success(&name);
    let hashed = hash(body.new).await?;
    let n = name.clone();
    let result = mutate(&state, move |f| f.set_password_hash(&n, hashed)).await;
    audit_now(&state, &name, "password change", result.is_ok(), "").await;
    result?;
    if let Some(t) = token_of(&headers) {
        state.0.sessions.remove_user_except(&name, &t);
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}
