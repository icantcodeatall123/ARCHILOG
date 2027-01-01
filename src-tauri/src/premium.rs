//! Premium (D-181): bought once through Stripe, and linked to a computer with the Google account
//! it was bought with. There is no user name or password, and an account links two computers.
//!
//! Who bought what is known by the membership server (`server/` in this repo). This file links
//! this computer to it and keeps the last answer, so premium works without a connection too. It
//! goes online only when `SERVER` is set and the user links an account (CLAUDE.md rule 8), and it
//! sends the name of this computer and its system, nothing about the library.

use std::time::Duration;

use base64::Engine as _;
use parking_lot::Mutex;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use specta::Type;
use tauri::{AppHandle, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Notify, mpsc, oneshot};

use crate::error::{AppError, AppResult};
use crate::keychain;

/// Where the membership server is, such as "https://members.example.com". None: premium does not
/// exist in this build. It is not shown, nothing is locked and nothing goes online.
const SERVER: Option<&str> = None;

/// What only members have (D-183). A command of one starts with `premium.require(Feature::…)?`,
/// and its screen asks `useLocked`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Feature {
    /// Identifying images with the user's own Claude.
    Identify,
    /// Importing from a memory card, and filing by work.
    CardImport,
    /// Presenting a collection, and exporting one.
    Present,
    /// Insights and the timeline.
    Insights,
    Duplicates,
}

const MEMBERS_ONLY: &[Feature] = &[
    Feature::Identify,
    Feature::CardImport,
    Feature::Present,
    Feature::Insights,
    Feature::Duplicates,
];

/// How many images a library without premium takes. One that has more already keeps them all, and
/// takes no new ones.
const FREE_IMAGES: u32 = 500;

/// How long the last answer counts while the server can't be reached. A refund takes this long
/// at most to arrive at a computer that stays offline.
const OFFLINE_DAYS: i64 = 30;
/// How long the browser has to come back from Google.
const PATIENCE: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum PremiumProblem {
    /// The membership server can't be reached.
    Offline,
    /// The server is there, but it can't sell or link yet: a key is missing on it.
    NotReady,
    /// The server, Google or Stripe failed.
    Failed,
    /// This computer is not linked, or was unlinked from another one.
    Unlinked,
    /// The feature is for members.
    MembersOnly,
}

impl From<PremiumProblem> for AppError {
    fn from(problem: PremiumProblem) -> Self {
        Self::Premium { problem }
    }
}

/// A computer the account is linked to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub name: String,
    /// "windows", "macos", "linux" or "other".
    pub platform: String,
    pub linked_at: i64,
    /// This one.
    pub current: bool,
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct PremiumState {
    /// This build has premium at all.
    pub available: bool,
    /// The linked Google account, or None.
    pub email: Option<String>,
    pub premium: bool,
    pub devices: Vec<Device>,
    /// What this computer can't use now, because it is for members.
    pub locked: Vec<Feature>,
    /// How many images the library takes, or None: as many as there are.
    pub image_limit: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum LinkAnswer {
    Linked,
    /// Both places are taken: one of these has to go first (`replace_device`).
    DeviceLimit {
        devices: Vec<Device>,
    },
    Cancelled,
}

/// What the server says about the account.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Membership {
    email: String,
    premium_since: Option<i64>,
    devices: Vec<Device>,
}

/// What is kept in the system's keychain.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Kept {
    token: String,
    checked_at: i64,
    membership: Membership,
}

/// Google said yes, and the server waits for this app to collect the link.
#[derive(Debug, Clone)]
struct Grant {
    code: String,
    verifier: String,
}

pub struct Premium {
    server: Option<String>,
    http: reqwest::Client,
    /// False in tests, which must not touch the keychain of whoever runs them.
    keeps: bool,
    kept: Mutex<Option<Kept>>,
    grant: Mutex<Option<Grant>>,
    /// Ends the wait for the browser when it is dropped.
    waiting: Mutex<Option<oneshot::Sender<()>>>,
    turned: Notify,
}

impl Premium {
    fn new(server: Option<String>, keeps: bool) -> Self {
        let kept = (server.is_some() && keeps)
            .then(keychain::premium)
            .flatten()
            .and_then(|s| serde_json::from_str(&s).ok());
        Self {
            server,
            http: reqwest::Client::builder()
                .user_agent(concat!("Plinth/", env!("CARGO_PKG_VERSION")))
                .connect_timeout(Duration::from_secs(8))
                .timeout(Duration::from_secs(25))
                .build()
                .unwrap_or_default(),
            keeps,
            kept: Mutex::new(kept),
            grant: Mutex::default(),
            waiting: Mutex::default(),
            turned: Notify::new(),
        }
    }

    /// As it was left, before the server is asked (`refresh_at_start`).
    pub fn start() -> Self {
        // Development builds can use the stand-in (server/test/local.ts).
        let other = cfg!(debug_assertions)
            .then(|| std::env::var("PLINTH_PREMIUM_SERVER").ok())
            .flatten();
        Self::new(other.or(SERVER.map(Into::into)), true)
    }

    /// Once at each start, when this computer is linked. The last answer counts until then.
    pub async fn refresh_at_start(&self) {
        if let Err(e) = self.refresh().await {
            tracing::info!("premium was not checked: {e}");
        }
    }

    fn state(&self) -> PremiumState {
        let kept = self.kept.lock();
        let member = kept.as_ref().map(|k| &k.membership);
        let premium = kept.as_ref().is_some_and(|k| counts(k, now()));
        // Without a server nobody could buy it, so nothing may be locked.
        let free = self.server.is_some() && !premium;
        PremiumState {
            available: self.server.is_some(),
            email: member.map(|m| m.email.clone()),
            premium,
            devices: member.map(|m| m.devices.clone()).unwrap_or_default(),
            locked: if free { MEMBERS_ONLY.into() } else { vec![] },
            image_limit: free.then_some(FREE_IMAGES),
        }
    }

    /// Stop here if this feature is for members and the user is not one.
    pub fn require(&self, feature: Feature) -> AppResult<()> {
        if self.is_open(feature) {
            return Ok(());
        }
        Err(PremiumProblem::MembersOnly.into())
    }

    pub fn is_open(&self, feature: Feature) -> bool {
        !self.state().locked.contains(&feature)
    }

    pub fn image_limit(&self) -> Option<u32> {
        self.state().image_limit
    }

    /// Waits until premium came or went. One that happened before the call counts too.
    pub async fn turned(&self) {
        self.turned.notified().await;
    }

    fn put(&self, kept: Option<Kept>) {
        let before = self.state().premium;
        *self.kept.lock() = kept;
        if self.state().premium != before {
            self.turned.notify_one();
        }
    }

    /// Ask the server again.
    async fn refresh(&self) -> AppResult<()> {
        let Some(token) = self.token() else {
            return Ok(());
        };
        let answer = self
            .ask(reqwest::Method::GET, "/v1/membership", None)
            .await?;
        self.keep(token, read(answer)?)
    }

    /// Open Google in the browser and wait for it to come back to this computer.
    async fn link(&self, open: impl Fn(&str) -> AppResult<()>) -> AppResult<LinkAnswer> {
        let server = self.server.as_ref().ok_or(PremiumProblem::NotReady)?;
        let (stop, stopped) = oneshot::channel();
        // An earlier wait ends here: its tab was closed, or the button was pressed twice.
        *self.waiting.lock() = Some(stop);
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let verifier = random();
        let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(Sha256::digest(verifier.as_bytes()));
        let port = listener.local_addr()?.port();
        open(&format!("{server}/link?port={port}&challenge={challenge}"))?;

        let code = tokio::select! {
            code = browser(listener, challenge) => code,
            _ = stopped => None,
            () = tokio::time::sleep(PATIENCE) => None,
        };
        let Some(code) = code else {
            return Ok(LinkAnswer::Cancelled);
        };
        *self.grant.lock() = Some(Grant { code, verifier });
        self.collect(None).await
    }

    /// Take the place Google's answer gives, instead of the computer `replace` if one is named.
    async fn collect(&self, replace: Option<&str>) -> AppResult<LinkAnswer> {
        #[derive(Deserialize)]
        struct Linked {
            token: String,
            #[serde(flatten)]
            membership: Membership,
        }
        #[derive(Deserialize)]
        struct Full {
            devices: Vec<Device>,
        }
        let grant = self.grant.lock().clone().ok_or(PremiumProblem::Unlinked)?;
        let body = json!({
            "grant": grant.code, "verifier": grant.verifier, "replace": replace,
            "name": computer_name(), "platform": std::env::consts::OS,
        });
        let answer = self
            .ask(reqwest::Method::POST, "/v1/devices", Some(body))
            .await?;
        if answer["error"] == "deviceLimit" {
            let Full { devices } = read(answer)?;
            return Ok(LinkAnswer::DeviceLimit { devices });
        }
        *self.grant.lock() = None;
        let Linked { token, membership } = read(answer)?;
        self.keep(token, membership)?;
        tracing::info!("this computer was linked to a premium account");
        Ok(LinkAnswer::Linked)
    }

    /// Unlink a computer: this one, or the other one of the account.
    async fn unlink(&self, id: &str) -> AppResult<()> {
        let current = self.kept.lock().as_ref().is_some_and(|k| {
            let mut devices = k.membership.devices.iter();
            devices.any(|d| d.current && d.id == id)
        });
        let done = self
            .ask(reqwest::Method::DELETE, &format!("/v1/devices/{id}"), None)
            .await;
        match done {
            Ok(_) if current => self.forget(),
            Ok(_) => self.refresh().await,
            // Already unlinked from the other computer.
            Err(AppError::Premium {
                problem: PremiumProblem::Unlinked,
            }) if current => Ok(()),
            Err(e) => Err(e),
        }
    }

    /// The page to pay on, or None when the account has premium already.
    async fn checkout(&self) -> AppResult<Option<String>> {
        let answer = self
            .ask(reqwest::Method::POST, "/v1/checkout", None)
            .await?;
        if answer["error"] == "alreadyPremium" {
            self.refresh().await?;
            return Ok(None);
        }
        Ok(Some(
            answer["url"]
                .as_str()
                .ok_or(PremiumProblem::Failed)?
                .to_owned(),
        ))
    }

    /// One call to the server. The refusals that are part of the way (`deviceLimit`,
    /// `alreadyPremium`) come back like an answer.
    async fn ask(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<Value>,
    ) -> AppResult<Value> {
        let server = self.server.as_ref().ok_or(PremiumProblem::NotReady)?;
        let mut request = self.http.request(method, format!("{server}{path}"));
        if let Some(token) = self.token() {
            request = request.bearer_auth(token);
        }
        if let Some(body) = body {
            request = request.json(&body);
        }
        let reply = request.send().await.map_err(|e| {
            tracing::warn!("the membership server can't be reached: {e}");
            PremiumProblem::Offline
        })?;
        let status = reply.status();
        let answer: Value = reply.json().await.unwrap_or_default();
        if status.is_success() || status == reqwest::StatusCode::CONFLICT {
            return Ok(answer);
        }
        tracing::warn!(%status, error = %answer["error"], "the membership server refused");
        Err(match answer["error"].as_str() {
            Some("unlinked") => {
                self.forget()?;
                PremiumProblem::Unlinked
            }
            Some("notReady") => PremiumProblem::NotReady,
            _ => PremiumProblem::Failed,
        }
        .into())
    }

    fn token(&self) -> Option<String> {
        self.kept.lock().as_ref().map(|k| k.token.clone())
    }

    fn keep(&self, token: String, membership: Membership) -> AppResult<()> {
        let kept = Kept {
            token,
            checked_at: now(),
            membership,
        };
        if self.keeps {
            let text = serde_json::to_string(&kept).map_err(|_| PremiumProblem::Failed)?;
            keychain::save_premium(&text)?;
        }
        self.put(Some(kept));
        Ok(())
    }

    fn forget(&self) -> AppResult<()> {
        self.put(None);
        if self.keeps {
            keychain::delete_premium()?;
        }
        Ok(())
    }
}

fn counts(kept: &Kept, now: i64) -> bool {
    kept.membership.premium_since.is_some()
        && now - kept.checked_at < OFFLINE_DAYS * 24 * 60 * 60 * 1000
}

fn read<T: DeserializeOwned>(answer: Value) -> AppResult<T> {
    serde_json::from_value(answer).map_err(|e| {
        tracing::warn!("the membership server's answer can't be read: {e}");
        PremiumProblem::Failed.into()
    })
}

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn random() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

/// The name the member knows this computer by, to tell their two apart.
fn computer_name() -> String {
    let name = gethostname::gethostname().to_string_lossy().into_owned();
    // macOS adds it for the local network.
    name.strip_suffix(".local").unwrap_or(&name).to_owned()
}

/// Wait for the browser to come back from Google. None when Cancel was pressed there.
async fn browser(listener: TcpListener, path: String) -> Option<String> {
    let (tell, mut told) = mpsc::channel(1);
    let accept = async {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                tokio::time::sleep(Duration::from_millis(200)).await;
                continue;
            };
            // Each on its own: browsers open connections ahead that never say anything.
            let (tell, path) = (tell.clone(), path.clone());
            tokio::spawn(async move {
                let heard = tokio::time::timeout(Duration::from_secs(10), hear(stream, &path));
                if let Ok(Ok(Some(answer))) = heard.await {
                    let _ = tell.send(answer).await;
                }
            });
        }
    };
    tokio::select! {
        answer = told.recv() => answer.flatten(),
        () = accept => None,
    }
}

/// One request. Some when it is Google's answer, which is on the path only our own link knows.
async fn hear(mut stream: TcpStream, path: &str) -> std::io::Result<Option<Option<String>>> {
    let mut head = Vec::new();
    while !head.ends_with(b"\r\n\r\n") && head.len() < 16 * 1024 {
        let mut part = [0u8; 2048];
        let n = stream.read(&mut part).await?;
        if n == 0 {
            break;
        }
        head.extend_from_slice(&part[..n]);
    }
    let head = String::from_utf8_lossy(&head);
    let target = head.split(' ').nth(1).unwrap_or_default();
    let url = reqwest::Url::parse(&format!("http://127.0.0.1{target}")).ok();
    let url = url.filter(|u| head.starts_with("GET ") && u.path().trim_start_matches('/') == path);
    let Some(url) = url else {
        stream
            .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await?;
        return Ok(None);
    };
    let page = "<!doctype html><meta charset=\"utf-8\"><title>Plinth</title>\
        <style>:root{color-scheme:light dark}body{font:17px/1.5 system-ui,sans-serif;\
        max-width:26rem;margin:22vh auto 0;padding:0 1.5rem}</style>\
        <p>You can close this tab and go back to Plinth.</p>";
    let reply = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nConnection: close\r\n\r\n{page}",
        page.len()
    );
    stream.write_all(reply.as_bytes()).await?;
    let grant = url.query_pairs().find(|(k, _)| k == "grant");
    Ok(Some(grant.map(|(_, v)| v.into_owned())))
}

fn open_in_browser(app: &AppHandle, url: &str) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| AppError::Io {
            message: e.to_string(),
        })
}

/// What is known now, without going online.
#[tauri::command]
#[specta::specta]
pub async fn premium_state(premium: State<'_, Premium>) -> AppResult<PremiumState> {
    Ok(premium.state())
}

/// The same, after asking the server.
#[tauri::command]
#[specta::specta]
pub async fn refresh_premium(premium: State<'_, Premium>) -> AppResult<PremiumState> {
    premium.refresh().await?;
    Ok(premium.state())
}

/// Link this computer to a Google account. Answers when the browser is back.
#[tauri::command]
#[specta::specta]
pub async fn link_google(app: AppHandle, premium: State<'_, Premium>) -> AppResult<LinkAnswer> {
    use tauri::Manager as _;
    let answer = premium.link(|url| open_in_browser(&app, url)).await;
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_focus();
    }
    answer
}

/// Stop waiting for the browser.
#[tauri::command]
#[specta::specta]
pub async fn cancel_link_google(premium: State<'_, Premium>) -> AppResult<()> {
    *premium.waiting.lock() = None;
    *premium.grant.lock() = None;
    Ok(())
}

/// Finish `link_google` by putting this computer in the place of another one.
#[tauri::command]
#[specta::specta]
pub async fn replace_device(premium: State<'_, Premium>, id: String) -> AppResult<LinkAnswer> {
    premium.collect(Some(&id)).await
}

#[tauri::command]
#[specta::specta]
pub async fn unlink_device(premium: State<'_, Premium>, id: String) -> AppResult<()> {
    premium.unlink(&id).await
}

/// Open the page to pay on in the browser. False when the account has premium already.
#[tauri::command]
#[specta::specta]
pub async fn buy_premium(app: AppHandle, premium: State<'_, Premium>) -> AppResult<bool> {
    let Some(url) = premium.checkout().await? else {
        return Ok(false);
    };
    open_in_browser(&app, &url)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use std::io::{BufRead as _, BufReader};
    use std::process::{Child, Command, Stdio};

    use super::*;

    /// The real server's code with stand-ins for Google and Stripe, so that these tests also hold
    /// the two sides together. Needs Node 22.18 or newer, as building the app does.
    struct Server {
        node: Child,
        url: String,
    }

    impl Server {
        fn start() -> Self {
            let mut node = Command::new("node")
                .arg(concat!(
                    env!("CARGO_MANIFEST_DIR"),
                    "/../server/test/local.ts"
                ))
                .arg("--until-stdin-closes")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .expect("Node runs the membership server");
            let mut url = String::new();
            BufReader::new(node.stdout.take().unwrap())
                .read_line(&mut url)
                .unwrap();
            assert!(url.starts_with("http"), "Node 22.18 or newer is needed");
            Self {
                node,
                url: url.trim().to_owned(),
            }
        }

        fn computer(&self) -> Premium {
            Premium::new(Some(self.url.clone()), false)
        }
    }

    impl Drop for Server {
        fn drop(&mut self) {
            let _ = self.node.kill();
            let _ = self.node.wait();
        }
    }

    /// What the browser and the person in it do: pick `who` at Google, or press Cancel.
    fn person(who: Option<&'static str>) -> impl Fn(&str) -> AppResult<()> {
        move |url| {
            let url = url.to_owned();
            tokio::spawn(async move {
                let browser = reqwest::Client::builder()
                    .redirect(reqwest::redirect::Policy::none())
                    .build()
                    .unwrap();
                let at =
                    |r: &reqwest::Response, h: &str| r.headers()[h].to_str().unwrap().to_owned();
                let start = browser.get(&url).send().await.unwrap();
                let google = reqwest::Url::parse(&at(&start, "location")).unwrap();
                let asked = |k: &str| {
                    let found = google.query_pairs().find(|(n, _)| n == k).unwrap();
                    found.1.into_owned()
                };
                let answer = match who {
                    Some(name) => format!("code={name}.{}", asked("nonce")),
                    None => "error=access_denied".into(),
                };
                let back = google
                    .join(&format!(
                        "/google/callback?{answer}&state={}",
                        asked("state")
                    ))
                    .unwrap();
                let cookie = at(&start, "set-cookie");
                let end = browser
                    .get(back)
                    .header("cookie", cookie.split(';').next().unwrap())
                    .send()
                    .await
                    .unwrap();
                let app = reqwest::Url::parse(&at(&end, "location")).unwrap();
                // What a browser asks for by itself must not end the wait.
                let icon = app.join("/favicon.ico").unwrap();
                assert_eq!(browser.get(icon).send().await.unwrap().status(), 404);
                assert_eq!(browser.get(app).send().await.unwrap().status(), 200);
            });
            Ok(())
        }
    }

    async fn pay(premium: &Premium) {
        let page = premium.checkout().await.unwrap().unwrap();
        let paid = reqwest::get(format!("{page}&pay")).await.unwrap();
        assert!(paid.status().is_success());
        premium.refresh().await.unwrap();
    }

    fn problem(r: AppResult<impl std::fmt::Debug>) -> PremiumProblem {
        match r.unwrap_err() {
            AppError::Premium { problem } => problem,
            e => panic!("{e}"),
        }
    }

    #[tokio::test]
    async fn bought_once_and_linked_to_two_computers() {
        let server = Server::start();
        let home = server.computer();
        assert_eq!(
            home.link(person(Some("ada"))).await.unwrap(),
            LinkAnswer::Linked
        );
        let state = home.state();
        assert_eq!(state.email.as_deref(), Some("ada@example.com"));
        assert!(!state.premium && state.devices[0].current);
        assert!(home.require(Feature::Present).is_err());
        assert_eq!(home.image_limit(), Some(500));
        pay(&home).await;
        assert!(home.state().premium);
        home.turned().await;
        assert!(home.require(Feature::Present).is_ok());
        assert_eq!(home.image_limit(), None);
        assert_eq!(home.checkout().await.unwrap(), None, "never sold twice");

        // The second computer has it with the link alone.
        let laptop = server.computer();
        laptop.link(person(Some("ada"))).await.unwrap();
        assert!(laptop.state().premium);

        // The third takes the place of one of them.
        let studio = server.computer();
        let LinkAnswer::DeviceLimit { devices } = studio.link(person(Some("ada"))).await.unwrap()
        else {
            panic!("a third computer was linked");
        };
        assert!(devices.len() == 2 && !studio.state().premium);
        let done = studio.collect(Some(&devices[0].id)).await.unwrap();
        assert_eq!(done, LinkAnswer::Linked);
        assert!(studio.state().premium);
        assert_eq!(problem(home.refresh().await), PremiumProblem::Unlinked);
        assert!(home.state().email.is_none() && !home.state().premium);

        // Someone else's account is not premium.
        home.link(person(Some("bo"))).await.unwrap();
        assert!(!home.state().premium);
    }

    #[tokio::test]
    async fn unlinks_this_computer_and_the_other_one() {
        let server = Server::start();
        let (home, laptop) = (server.computer(), server.computer());
        home.link(person(Some("ada"))).await.unwrap();
        laptop.link(person(Some("ada"))).await.unwrap();
        home.refresh().await.unwrap();
        let devices = home.state().devices;
        let id = |current| &devices.iter().find(|d| d.current == current).unwrap().id;
        home.unlink(id(false)).await.unwrap();
        assert_eq!(home.state().devices.len(), 1);
        assert_eq!(problem(laptop.refresh().await), PremiumProblem::Unlinked);
        home.unlink(id(true)).await.unwrap();
        assert!(home.state().email.is_none());
    }

    #[tokio::test]
    async fn a_link_can_be_given_up() {
        let server = Server::start();
        let home = server.computer();
        let answer = home.link(person(None)).await.unwrap();
        assert_eq!(answer, LinkAnswer::Cancelled);
        // The tab was closed, and the button pressed again.
        let (first, second) = tokio::join!(home.link(|_| Ok(())), home.link(person(Some("ada"))));
        assert_eq!(first.unwrap(), LinkAnswer::Cancelled);
        assert_eq!(second.unwrap(), LinkAnswer::Linked);
    }

    #[tokio::test]
    async fn premium_lasts_a_month_without_a_connection() {
        let server = Server::start();
        let home = server.computer();
        home.link(person(Some("ada"))).await.unwrap();
        pay(&home).await;
        drop(server);
        assert_eq!(problem(home.refresh().await), PremiumProblem::Offline);
        assert!(home.state().premium);
        let kept = home.kept.lock().clone().unwrap();
        let day = 24 * 60 * 60 * 1000;
        assert!(counts(&kept, kept.checked_at + 29 * day));
        assert!(!counts(&kept, kept.checked_at + 31 * day));
    }

    #[test]
    fn nothing_is_locked_while_nobody_can_buy_it() {
        let off = Premium::new(None, false);
        assert!(MEMBERS_ONLY.iter().all(|f| off.is_open(*f)));
        assert_eq!(off.image_limit(), None);
        assert!(!off.state().available);
        let sold = Premium::new(Some("http://127.0.0.1:1".into()), false);
        assert!(!MEMBERS_ONLY.iter().any(|f| sold.is_open(*f)));
    }
}
