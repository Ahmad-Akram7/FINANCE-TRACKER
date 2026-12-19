use chrono::{Local, NaiveDate};
use gloo_file::futures::read_as_text;
use gloo_storage::{LocalStorage, Storage};
use serde::{Deserialize, Serialize};
use wasm_bindgen_futures::spawn_local;
use wasm_bindgen::JsCast;
use web_sys::{Blob, HtmlAnchorElement, HtmlInputElement, Url};
use yew::prelude::*;

const STORE: &str = "ledger-rust-v1";

#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum TxKind { Income, Expense, Savings }
impl TxKind {
    fn label(&self) -> &'static str { match self { Self::Income => "Income", Self::Expense => "Spent", Self::Savings => "Savings" } }
    fn sign(&self) -> f64 { match self { Self::Income => 1.0, Self::Expense => -1.0, Self::Savings => -1.0 } }
}
#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct Transaction { id: String, kind: TxKind, amount: f64, category: String, date: String, #[serde(default)] note: String }
#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct Budget { category: String, limit: f64 }
#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct Goal { id: String, name: String, target: f64, saved: f64, #[serde(default)] date: String }
#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct KhataPayment { id: String, amount: f64, date: String, #[serde(default)] note: String }
#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct KhataEntry {
    id: String, person: String, direction: String, amount: f64,
    #[serde(default)] paid: f64,
    date: String,
    #[serde(default)] note: String,
    #[serde(default)] due_date: String,
    #[serde(default)] payments: Vec<KhataPayment>,
}
#[derive(Clone, PartialEq, Serialize, Deserialize, Default)]
struct LedgerData {
    transactions: Vec<Transaction>,
    budgets: Vec<Budget>,
    goals: Vec<Goal>,
    khata: Vec<KhataEntry>,
    people: Vec<String>,
}
impl LedgerData {
    fn load() -> Self {
        if let Ok(data) = LocalStorage::get::<LedgerData>(STORE) { return data; }
        let mut d = Self::default();
        d.budgets = LocalStorage::get("ledger-budgets").unwrap_or_default();
        d.goals = LocalStorage::get("ledger-goals").unwrap_or_default();
        d.khata = LocalStorage::get("ledger-ious").unwrap_or_default();
        d.people = LocalStorage::get("ledger-people").unwrap_or_default();
        d
    }
    fn persist(&self) { let _ = LocalStorage::set(STORE, self); }
}
fn today() -> String { Local::now().date_naive().to_string() }
fn money(n: f64) -> String { format!("Rs {:.2}", n) }
fn valid_date(s: &str) -> bool { NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok() }
fn month(s: &str) -> String { s.get(0..7).unwrap_or("").to_string() }
fn current_month() -> String { Local::now().format("%Y-%m").to_string() }
fn parse_record_date(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").or_else(|_| NaiveDate::parse_from_str(s, "%d/%m/%Y")).ok()
}
fn esc_name(s: &str) -> String { s.trim().to_string() }

fn import_khata(value: Option<&serde_json::Value>) -> Result<Vec<KhataEntry>, String> {
    let Some(entries) = value.and_then(|v| v.as_array()) else { return Ok(Vec::new()); };
    entries.iter().map(|entry| {
        let person = entry.get("person").or_else(|| entry.get("name")).and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let amount = entry.get("amount").and_then(|v| v.as_f64()).ok_or("A lending record has an invalid amount")?;
        let direction_raw = entry.get("direction").or_else(|| entry.get("type")).and_then(|v| v.as_str()).unwrap_or("owed-to-me");
        let direction = match direction_raw { "i-owe" | "borrowed" => "i-owe", _ => "owed-to-me" }.to_string();
        let paid = entry.get("paid").or_else(|| entry.get("paid_amount")).and_then(|v| v.as_f64()).unwrap_or(0.0);
        if person.is_empty() || !amount.is_finite() || amount <= 0.0 || !paid.is_finite() || paid < 0.0 {
            return Err("A lending record failed validation; nothing was imported".into());
        }
        let payments = match entry.get("payments").and_then(|v| v.as_array()) {
            Some(items) => serde_json::from_value::<Vec<KhataPayment>>(serde_json::Value::Array(items.clone()))
                .map_err(|_| "A lending record contains invalid payment history")?,
            None => Vec::new(),
        };
        Ok(KhataEntry {
            id: entry.get("id").and_then(|v| v.as_str()).filter(|v| !v.is_empty()).map(str::to_owned).unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
            person, direction, amount: (amount * 100.0).round() / 100.0,
            paid: (paid * 100.0).round() / 100.0,
            date: entry.get("date").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            note: entry.get("note").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            due_date: entry.get("due_date").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            payments,
        })
    }).collect()
}

fn import_backup(raw: &str) -> Result<LedgerData, String> {
    let v: serde_json::Value = serde_json::from_str(raw).map_err(|e| format!("Invalid JSON: {e}"))?;
    let mut d = LedgerData::default();
    let txs = v.get("transactions").and_then(|x| x.as_array()).cloned().unwrap_or_default();
    for t in &txs {
        let kind = match t.get("type").or_else(|| t.get("kind")).and_then(|x| x.as_str()).unwrap_or("expense") {
            "income" => TxKind::Income, "savings" => TxKind::Savings, "expense" => TxKind::Expense,
            _ => return Err("A transaction has an unknown type".into()),
        };
        let amount = t.get("amount").and_then(|x| x.as_f64()).ok_or("A transaction has an invalid amount")?;
        let category = t.get("category").and_then(|x| x.as_str()).unwrap_or("Imported").trim().to_string();
        let date = t.get("date").and_then(|x| x.as_str()).unwrap_or("").to_string();
        if !amount.is_finite() || amount <= 0.0 || category.is_empty() || !valid_date(&date) { return Err("A transaction failed validation; nothing was imported".into()); }
        d.transactions.push(Transaction {
            id: t.get("id").and_then(|x| x.as_str()).filter(|x| !x.is_empty()).map(str::to_owned).unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
            kind, amount: (amount * 100.0).round() / 100.0, category, date,
            note: t.get("description").or_else(|| t.get("note")).and_then(|x| x.as_str()).unwrap_or("").to_string(),
        });
    }
    d.budgets = match v.get("budgets").and_then(|x| x.as_array()) {
        Some(_) => serde_json::from_value(v["budgets"].clone()).map_err(|_| "Backup budgets are invalid")?,
        None => Vec::new(),
    };
    d.goals = match v.get("goals").and_then(|x| x.as_array()) {
        Some(_) => serde_json::from_value(v["goals"].clone()).map_err(|_| "Backup goals are invalid")?,
        None => Vec::new(),
    };
    d.khata = import_khata(v.get("ious").or_else(|| v.get("khata")).or_else(|| v.get("records")))?;
    d.people = match v.get("people").and_then(|x| x.as_array()) {
        Some(_) => serde_json::from_value(v["people"].clone()).map_err(|_| "Backup people list is invalid")?,
        None => Vec::new(),
    };
    for entry in &d.khata {
        if !d.people.iter().any(|name| name.eq_ignore_ascii_case(&entry.person)) { d.people.push(entry.person.clone()); }
    }
    Ok(d)
}

#[function_component(App)]
fn app() -> Html {
    let data = use_state(LedgerData::load);
    let page = use_state(|| "Home".to_string());
    let quick_action = use_state(String::new);
    let person_name = use_state(String::new);
    let dark = use_state(|| LocalStorage::get::<bool>("ledger-rust-dark").unwrap_or(true));
    let notice = use_state(|| String::new());
    let tx_kind = use_state(|| "expense".to_string());
    let tx_amount = use_state(String::new);
    let tx_category = use_state(String::new);
    let tx_date = use_state(today);
    let tx_note = use_state(String::new);
    let search = use_state(String::new);
    let budget_category = use_state(String::new);
    let budget_limit = use_state(String::new);
    let goal_name = use_state(String::new);
    let goal_target = use_state(String::new);
    let khata_person = use_state(String::new);
    let khata_amount = use_state(String::new);
    let khata_direction = use_state(|| "owed-to-me".to_string());
    let split_names = use_state(String::new);
    let split_amount = use_state(String::new);
    let khata_date = use_state(today);
    let khata_due_date = use_state(String::new);
    let khata_note = use_state(String::new);
    let khata_search = use_state(String::new);
    let khata_filter = use_state(|| "all".to_string());
    let payment_entry = use_state(String::new);
    let payment_amount = use_state(String::new);
    let payment_note = use_state(String::new);

    {
        let data = data.clone();
        use_effect_with((*data).clone(), move |d| { d.persist(); || () });
    }
    {
        let dark = *dark;
        use_effect_with(dark, move |is_dark| {
            if let Some(root) = web_sys::window().and_then(|w| w.document()).and_then(|d| d.document_element()) {
                let _ = root.set_attribute("data-theme", if *is_dark { "dark" } else { "light" });
            }
            let _ = LocalStorage::set("ledger-rust-dark", *is_dark);
            || ()
        });
    }

    let now = current_month();
    let income: f64 = data.transactions.iter().filter(|t| t.kind == TxKind::Income && month(&t.date) == now).map(|t| t.amount).sum();
    let expenses: f64 = data.transactions.iter().filter(|t| t.kind == TxKind::Expense && month(&t.date) == now).map(|t| t.amount).sum();
    let savings: f64 = data.transactions.iter().filter(|t| t.kind == TxKind::Savings && month(&t.date) == now).map(|t| t.amount).sum();
    let net = income - expenses - savings;
    let rate = if income > 0.0 { savings / income * 100.0 } else { 0.0 };

    let nav = ["Home", "Activity", "People", "More"];
    let nav_buttons = nav.iter().map(|label| {
        let page = page.clone(); let label = (*label).to_string(); let active = *page == label || (label == "More" && ["Budgets", "Savings goals", "Lending"].contains(&page.as_str())); let page_label = label.clone();
        html! { <button class={classes!("nav-link", active.then_some("active"))} onclick={Callback::from(move |_| page.set(page_label.clone()))}>
            {icon(match label.as_str() { "Home"=>"grid", "Activity"=>"arrows", "People"=>"users", _=>"grid"})}<span>{label}</span>
        </button> }
    }).collect::<Html>();

    let add_tx = {
        let data=data.clone(); let amount=tx_amount.clone(); let category=tx_category.clone(); let date=tx_date.clone(); let note=tx_note.clone(); let kind=tx_kind.clone(); let notice=notice.clone(); let action=quick_action.clone();
        Callback::from(move |e: SubmitEvent| {
            e.prevent_default();
            let n = amount.parse::<f64>().unwrap_or(0.0);
            let cat = esc_name(&category);
            if !n.is_finite() || n <= 0.0 || cat.is_empty() || !valid_date(&date) { notice.set("Enter a valid amount, category and date".into()); return; }
            let k = match kind.as_str() { "income"=>TxKind::Income, "savings"=>TxKind::Savings, _=>TxKind::Expense };
            let mut d=(*data).clone();
            d.transactions.push(Transaction{id:uuid::Uuid::new_v4().to_string(),kind:k,amount:(n*100.0).round()/100.0,category:cat,date:(*date).clone(),note:(*note).clone()});
            d.transactions.sort_by(|a,b| b.date.cmp(&a.date));
            data.set(d); amount.set(String::new()); category.set(String::new()); note.set(String::new()); action.set(String::new()); notice.set("Spent saved on this device".into());
        })
    };
    let add_person = {
        let data=data.clone(); let name=person_name.clone(); let notice=notice.clone();
        Callback::from(move |e: SubmitEvent| { e.prevent_default(); let value=esc_name(&name); if value.is_empty() { notice.set("Enter a name".into()); return; }
            let mut d=(*data).clone(); if d.people.iter().any(|p|p.eq_ignore_ascii_case(&value)) { notice.set("That person is already in your list".into()); return; }
            d.people.push(value); d.people.sort_by_key(|p|p.to_lowercase()); data.set(d); name.set(String::new()); notice.set("Person added".into());
        })
    };
    let add_budget = {
        let data=data.clone(); let category=budget_category.clone(); let limit=budget_limit.clone(); let notice=notice.clone();
        Callback::from(move |e: SubmitEvent| { e.prevent_default(); let n=limit.parse::<f64>().unwrap_or(0.0); let c=esc_name(&category); if c.is_empty()||!n.is_finite()||n<=0.0 {notice.set("Enter a category and a positive limit".into());return}
            let mut d=(*data).clone(); d.budgets.retain(|b|b.category.to_lowercase()!=c.to_lowercase());d.budgets.push(Budget{category:c,limit:n});data.set(d);category.set(String::new());limit.set(String::new());notice.set("Budget saved".into());
        })
    };
    let add_goal = {
        let data=data.clone();let name=goal_name.clone();let target=goal_target.clone();let notice=notice.clone();
        Callback::from(move |e:SubmitEvent|{e.prevent_default();let n=target.parse::<f64>().unwrap_or(0.0);let label=esc_name(&name);if label.is_empty()||!n.is_finite()||n<=0.0{notice.set("Enter a goal name and target".into());return}
            let mut d=(*data).clone();d.goals.push(Goal{id:uuid::Uuid::new_v4().to_string(),name:label,target:n,saved:0.0,date:String::new()});data.set(d);name.set(String::new());target.set(String::new());notice.set("Savings goal created".into());
        })
    };
    let add_khata = {
        let data=data.clone();let person=khata_person.clone();let amount=khata_amount.clone();let direction=khata_direction.clone();let notice=notice.clone();
        let date=khata_date.clone(); let due=khata_due_date.clone(); let note=khata_note.clone(); let action=quick_action.clone();
        Callback::from(move |e:SubmitEvent|{e.prevent_default();let n=amount.parse::<f64>().unwrap_or(0.0);let p=esc_name(&person);if p.is_empty()||!n.is_finite()||n<=0.0{notice.set("Enter a person and a positive amount".into());return}
            let mut d=(*data).clone();if !d.people.iter().any(|x|x.eq_ignore_ascii_case(&p)){d.people.push(p.clone())}
            d.khata.push(KhataEntry{id:uuid::Uuid::new_v4().to_string(),person:p,direction:(*direction).clone(),amount:(n*100.0).round()/100.0,paid:0.0,date:(*date).clone(),note:esc_name(&note),due_date:(*due).clone(),payments:Vec::new()});
            data.set(d);person.set(String::new());amount.set(String::new());note.set(String::new());due.set(String::new());date.set(today());action.set(String::new());notice.set("Lending record saved".into());
        })
    };
    let add_khata_payment = {
        let data=data.clone(); let id=payment_entry.clone(); let amount=payment_amount.clone(); let note=payment_note.clone(); let notice=notice.clone();
        Callback::from(move |e:SubmitEvent| {
            e.prevent_default();
            let n=amount.parse::<f64>().unwrap_or(0.0);
            if !n.is_finite() || n<=0.0 { notice.set("Enter a positive payment amount".into()); return; }
            let mut d=(*data).clone();
            let mut found=false;
            for entry in &mut d.khata {
                if entry.id == (*id).clone() {
                    let remaining=(entry.amount-entry.paid).max(0.0);
                    let rounded=(n*100.0).round()/100.0;
                    if rounded > remaining + 0.005 { notice.set(format!("Payment exceeds the remaining balance of {}",money(remaining))); return; }
                    let applied=rounded.min(remaining);
                    entry.paid=((entry.paid+applied)*100.0).round()/100.0;
                    entry.payments.push(KhataPayment{id:uuid::Uuid::new_v4().to_string(),amount:applied,date:today(),note:esc_name(&note)});
                    found=true;
                    break;
                }
            }
            if found { data.set(d); amount.set(String::new()); note.set(String::new()); id.set(String::new()); notice.set("Payment recorded. The outstanding balance has been updated.".into()); }
            else { notice.set("That lending record could not be found".into()); }
        })
    };
    let add_split = {
        let data=data.clone();let names=split_names.clone();let amount=split_amount.clone();let notice=notice.clone();
        Callback::from(move |e:SubmitEvent|{e.prevent_default();let n=amount.parse::<f64>().unwrap_or(0.0);let people=names.split(',').map(esc_name).filter(|s|!s.is_empty()).collect::<Vec<_>>();let mut unique=people.clone();unique.sort();unique.dedup_by(|a,b|a.eq_ignore_ascii_case(b));
            if !n.is_finite()||n<=0.0||unique.len()<2||unique.len()>3{notice.set("Enter an amount and 2 or 3 distinct names, separated by commas".into());return}
            let share=(n*100.0/unique.len() as f64).floor()/100.0;let mut d=(*data).clone();for (i,p) in unique.iter().enumerate(){if !d.people.iter().any(|x|x.eq_ignore_ascii_case(p)){d.people.push(p.clone())}let part=if i==unique.len()-1{((n-share*(unique.len() as f64-1.0))*100.0).round()/100.0}else{share};d.khata.push(KhataEntry{id:uuid::Uuid::new_v4().to_string(),person:p.clone(),direction:"owed-to-me".into(),amount:part,paid:0.0,date:today(),note:"Shared expense split".into(),due_date:String::new(),payments:Vec::new()});}data.set(d);names.set(String::new());amount.set(String::new());notice.set("Split entries added to khata".into());
        })
    };
    let delete_tx = {
        let data=data.clone(); Callback::from(move |id:String| {let mut d=(*data).clone();d.transactions.retain(|t|t.id!=id);data.set(d);})
    };
    let filtered = data.transactions.iter().filter(|t| {
        let q=search.to_lowercase(); q.is_empty()||t.category.to_lowercase().contains(&q)||t.note.to_lowercase().contains(&q)
    }).cloned().collect::<Vec<_>>();
    let total_receivable: f64 = data.khata.iter().filter(|e|e.direction=="owed-to-me").map(|e|(e.amount-e.paid).max(0.0)).sum();
    let total_payable: f64 = data.khata.iter().filter(|e|e.direction=="i-owe").map(|e|(e.amount-e.paid).max(0.0)).sum();
    let person_totals = people_balances(&data.khata);
    let mut people_names = data.people.clone();
    for (name, _, _) in &person_totals { if !people_names.iter().any(|p|p.eq_ignore_ascii_case(name)) { people_names.push(name.clone()); } }
    people_names.sort_by_key(|name|name.to_lowercase());
    let visible_khata = data.khata.iter().filter(|entry| {
        let q=khata_search.to_lowercase();
        let matches_search=q.is_empty()||entry.person.to_lowercase().contains(&q)||entry.note.to_lowercase().contains(&q);
        let matches_filter=*khata_filter=="all"||entry.direction==*khata_filter||(*khata_filter=="pending"&&(entry.amount-entry.paid)>0.005)||(*khata_filter=="settled"&&(entry.amount-entry.paid)<=0.005);
        matches_search&&matches_filter
    }).collect::<Vec<_>>();
    let backup = {
        let data=(*data).clone();
        Callback::from(move |_| {
            let json=serde_json::json!({"version":1,"exportedAt":Local::now().to_rfc3339(),"transactions":data.transactions,"budgets":data.budgets,"goals":data.goals,"ious":data.khata,"people":data.people}).to_string();
            if let Ok(blob)=Blob::new_with_str_sequence(&js_sys::Array::of1(&wasm_bindgen::JsValue::from_str(&json))) {
                if let Ok(url)=Url::create_object_url_with_blob(&blob) {
                    if let Some(doc)=web_sys::window().and_then(|w|w.document()) {
                        if let Ok(el)=doc.create_element("a") { if let Ok(a)=el.dyn_into::<HtmlAnchorElement>() {a.set_href(&url);a.set_download("monetra-backup.json");a.click();let _=Url::revoke_object_url(&url);} }
                    }
                }
            }
        })
    };
    let import = {
        let data=data.clone();let notice=notice.clone();
        Callback::from(move |e:Event| {let input=e.target_unchecked_into::<HtmlInputElement>();let approved=web_sys::window().and_then(|w|w.confirm_with_message("Restore this backup and replace your current Monetra data? Export a backup first if needed.").ok()).unwrap_or(false);if !approved{return}if let Some(files)=input.files(){if let Some(file)=files.get(0){let data=data.clone();let notice=notice.clone();spawn_local(async move{let browser_blob: Blob = file.unchecked_into(); let file_blob = gloo_file::Blob::from(browser_blob); match read_as_text(&file_blob).await{Ok(raw)=>match import_backup(&raw){Ok(d)=>{data.set(d);notice.set("Backup restored".into())},Err(err)=>notice.set(err)},Err(_)=>notice.set("Could not read that file".into())}})}}})
    };
    let theme_click = {let dark=dark.clone();Callback::from(move |_|dark.set(!*dark))};

    html! {
    <div class="shell">
      <aside class="sidebar">
        <a class="brand" href="#top"><span class="brand-mark">{icon("ledger")}</span><span><strong>{"Monetra"}</strong><small>{"MONEY, IN GOOD ORDER"}</small></span></a>
        <div class="nav-label">{"Workspace"}</div>
        <nav>{nav_buttons}</nav>
        <div class="side-bottom">
          <div class="privacy"><span class="status-dot"></span><span><strong>{"Stored on this device"}</strong><small>{"No bank connection or account"}</small></span></div>
          <div class="side-actions"><button class="quiet-button" onclick={backup.clone()}>{icon("download")}{"Backup"}</button><label class="quiet-button file-button">{icon("upload")}{"Restore"}<input type="file" accept=".json,application/json" onchange={import.clone()}/></label></div>
          <a class="legacy-link" href="./legacy/" target="_blank" rel="noreferrer">{"Open the previous tracker to export older records"}</a>
        </div>
      </aside>
      <main class="main" id="top">
        <header class="topbar"><div><span class="topbar-context">{"YOUR FINANCES"}</span><h1>{(*page).clone()}</h1></div>
          <div class="top-actions"><span class="saved-state"><i></i>{"Saved locally"}</span><button class="theme-button" onclick={theme_click}>{if *dark {"Light appearance"} else {"Dark appearance"}}</button><div class="action-group"><button class="primary-button" onclick={Callback::from({let page=page.clone();let action=quick_action.clone();let kind=tx_kind.clone();move |_|{page.set("Home".into());action.set("Spent".into());kind.set("expense".into());}})}>{"Spent"}</button><button class="secondary-button" onclick={Callback::from({let page=page.clone();let action=quick_action.clone();let direction=khata_direction.clone();move |_|{page.set("Home".into());action.set("Lent".into());direction.set("owed-to-me".into());}})}>{"Lent"}</button><button class="secondary-button" onclick={Callback::from({let page=page.clone();let action=quick_action.clone();let direction=khata_direction.clone();move |_|{page.set("Home".into());action.set("Borrowed".into());direction.set("i-owe".into());}})}>{"Borrowed"}</button></div></div>
        </header>
        <div class="content">
          <div class="notice-line" role="status">{(*notice).clone()}</div>
          {if *page=="Home" {
            html!{<>
              <section class="welcome-row"><div><h2>{"Your money, in one place"}</h2><p>{"Track your own spending and money moving between people."}</p></div><span class="period-label">{Local::now().format("%B %Y").to_string()}</span></section>
              {if quick_action.is_empty(){Html::default()}else{html!{<section class="surface quick-entry"><div class="section-head"><div><h3>{format!("Add {}",*quick_action)}</h3><p>{if *quick_action=="Spent" {"Record something you paid for yourself."}else if *quick_action=="Lent" {"Record money you gave to someone."}else{"Record money you borrowed from someone."}}</p></div><button type="button" class="quiet-button" onclick={Callback::from({let action=quick_action.clone();move |_|action.set(String::new())})}>{"Close"}</button></div>
                {if *quick_action=="Spent"{spent_form(tx_amount.clone(),tx_category.clone(),tx_date.clone(),tx_note.clone(),add_tx.clone())}else{lending_form(khata_person.clone(),khata_amount.clone(),khata_date.clone(),khata_due_date.clone(),khata_note.clone(),add_khata.clone())}}
              </section>}}}
              <section class="metrics">
                <article class="metric-card"><span>{"Income"}</span><strong class="positive">{money(income)}</strong><small>{"This month"}</small></article>
                <article class="metric-card"><span>{"Spent"}</span><strong class="negative">{money(expenses)}</strong><small>{"This month"}</small></article>
                <article class="metric-card metric-feature"><span>{"Net cash flow"}</span><strong>{money(net)}</strong><small>{"After expenses and savings transfers"}</small></article>
                <article class="metric-card"><span>{"Savings rate"}</span><strong>{format!("{:.1}%",rate)}</strong><small>{"Recorded savings ÷ income"}</small></article>
              </section>
              <section class="overview-grid">
                <article class="surface cashflow"><div class="section-head"><div><h3>{"Recent activity"}</h3><p>{"Your latest recorded transactions"}</p></div><button class="text-button" onclick={Callback::from({let page=page.clone();move |_|page.set("Activity".into())})}>{"All activity →"}</button></div>
                  {transaction_table(data.transactions.iter().take(6).cloned().collect(),delete_tx.clone())}
                </article>
                <article class="surface"><div class="section-head"><div><h3>{"Spending by category"}</h3><p>{"Current month"}</p></div></div>{category_list(&data.transactions)}
                  <div class="insight-note"><span class="insight-rule"></span><p>{if net>=0.0 {"Your recorded cash flow is positive this month."}else{"Recorded expenses and savings transfers exceed income this month."}}</p></div>
                </article>
              </section>
              <section class="surface lending-glance">
                <div><h3>{"Money between people"}</h3><p>{"A quick view of what you have lent and borrowed."}</p></div>
                <div class="glance-balances"><div><small>{"To receive"}</small><strong class="positive">{money(total_receivable)}</strong></div><div><small>{"To repay"}</small><strong class="negative">{money(total_payable)}</strong></div></div>
                <button class="text-button" onclick={Callback::from({let page=page.clone();move |_|page.set("People".into())})}>{"View people"}</button>
              </section>

            </>}
          } else if *page=="Activity" {
            html!{<section class="surface page-surface"><div class="section-head"><div><h2>{"Activity"}</h2><p>{"Your personal spending, income and savings records"}</p></div><input class="search" placeholder="Search category or note" value={(*search).clone()} oninput={Callback::from({let s=search.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></div>
              {transaction_table(filtered,delete_tx.clone())}
              <div class="subsection"><h3>{"New transaction"}</h3>{transaction_form(tx_kind.clone(),tx_amount.clone(),tx_category.clone(),tx_date.clone(),tx_note.clone(),add_tx.clone())}</div>
            </section>}
          } else if *page=="People" {
            html!{<>
              <section class="surface page-surface"><div class="section-head"><div><h2>{"People"}</h2><p>{"Keep contacts in one place and see what is outstanding."}</p></div></div>
                <form class="person-add-form" onsubmit={add_person}><input required={true} maxlength="80" placeholder="Add a person" value={(*person_name).clone()} oninput={Callback::from({let s=person_name.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/><button class="primary-button">{"Add person"}</button></form>
                {if data.people.is_empty() && person_totals.is_empty(){html!{<div class="empty-state">{"No people added yet. Add someone here or record a lent or borrowed amount."}</div>}}else{html!{<div class="person-directory">{for people_names.iter().map(|name|{let balance=person_totals.iter().find(|(person,_,_)|person.eq_ignore_ascii_case(name));html!{<article class="person-directory-row"><div><strong>{name}</strong><small>{if let Some((_,receivable,payable))=balance{if *receivable>0.0&&*payable>0.0{"Both directions"}else if *receivable>0.0{"They owe you"}else if *payable>0.0{"You owe them"}else{"No outstanding balance"}}else{"No lending records yet"}}</small></div><div class="person-balance-values">{if let Some((_,receivable,payable))=balance{if *receivable>0.0{html!{<span class="positive">{money(*receivable)}</span>}}else{Html::default()}}else{Html::default()}}{if let Some((_,_,payable))=balance{if *payable>0.0{html!{<span class="negative">{money(*payable)}</span>}}else{Html::default()}}else{Html::default()}}</div></article>}})}</div>}}}
              </section>
              <section class="surface lending-records"><div class="section-head"><div><h2>{"Recent money between people"}</h2><p>{"Open the full record to add repayments or review payment history."}</p></div><button class="text-button" onclick={Callback::from({let page=page.clone();move |_|page.set("Lending".into())})}>{"Manage repayments"}</button></div>{if data.khata.is_empty(){html!{<div class="empty-state compact">{"No lent or borrowed records yet."}</div>}}else{html!{<div class="khata-list">{for data.khata.iter().rev().take(8).map(|entry|html!{<article class="khata-record"><div class="khata-record-head"><div><strong>{&entry.person}</strong><small>{if entry.direction=="owed-to-me"{"You lent"}else{"You borrowed"} }{" · "}{&entry.date}{if !entry.note.is_empty(){format!(" · {}",entry.note)}else{String::new()}}</small></div><div class="khata-amount"><strong>{money((entry.amount-entry.paid).max(0.0))}</strong><small>{if entry.amount-entry.paid<=0.005{"Settled"}else{"Outstanding"}}</small></div></div></article>})}</div>}}}</section>
            </>}
          } else if *page=="More" {
            html!{<section class="surface page-surface"><div class="section-head"><div><h2>{"More tools"}</h2><p>{"Budgets, savings goals and repayment history."}</p></div></div>
              <div class="more-nav">{for [("Budgets","Set monthly spending limits"),("Savings goals","Track progress towards a target"),("Lending","Record repayments and review balances")].iter().map(|(label,description)|{let page=page.clone();let target=(*label).to_string();html!{<button type="button" class="more-nav-item" onclick={Callback::from(move |_|page.set(target.clone()))}><span><strong>{*label}</strong><small>{*description}</small></span><span class="more-nav-arrow" aria-hidden="true">{"→"}</span></button>}})}</div>
            </section>}
          } else if *page=="Budgets" {
            html!{<div class="two-column"><section class="surface"><h2>{"Monthly budgets"}</h2><p class="muted">{"Set a limit for each spending category"}</p><form class="entry-form" onsubmit={add_budget}><label>{"Category"}<input required={true} value={(*budget_category).clone()} oninput={Callback::from({let s=budget_category.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label><label>{"Monthly limit"}<input required={true} type="number" min="0.01" step="0.01" value={(*budget_limit).clone()} oninput={Callback::from({let s=budget_limit.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label><button class="primary-button">{"Save budget"}</button></form></section>
              <section class="surface"><h2>{"Budget status"}</h2>{for data.budgets.iter().map(|b|{let spent:f64=data.transactions.iter().filter(|t|t.kind==TxKind::Expense&&month(&t.date)==now&&t.category.eq_ignore_ascii_case(&b.category)).map(|t|t.amount).sum();let pct=if b.limit>0.0{(spent/b.limit*100.0).min(100.0)}else{0.0};html!{<div class="budget-row"><div class="row-between"><strong>{&b.category}</strong><span>{money(spent)}{" / "}{money(b.limit)}</span></div><div class="meter"><i style={format!("width:{pct}%")}></i></div><small>{format!("{:.0}% used",if b.limit>0.0{spent/b.limit*100.0}else{0.0})}</small></div>}})}</section></div>}
          } else if *page=="Savings goals" {
            html!{<div class="two-column"><section class="surface"><h2>{"Create a savings goal"}</h2><form class="entry-form" onsubmit={add_goal}><label>{"Goal name"}<input required={true} value={(*goal_name).clone()} oninput={Callback::from({let s=goal_name.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label><label>{"Target amount"}<input required={true} type="number" min="0.01" step="0.01" value={(*goal_target).clone()} oninput={Callback::from({let s=goal_target.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label><button class="primary-button">{"Create goal"}</button></form></section>
              <section class="surface"><h2>{"Your goals"}</h2>{for data.goals.iter().map(|g|{let pct=if g.target>0.0{(g.saved/g.target*100.0).min(100.0)}else{0.0};html!{<div class="goal-row"><div class="row-between"><strong>{&g.name}</strong><span>{money(g.saved)}{" / "}{money(g.target)}</span></div><div class="meter"><i style={format!("width:{pct}%")}></i></div><small>{format!("{:.0}% saved",pct)}</small></div>}})}</section></div>}
          } else if *page=="Lending" {
            html!{<>
              <section class="metrics lending-metrics">
                <article class="metric-card metric-feature"><span>{"To receive"}</span><strong class="positive">{money(total_receivable)}</strong><small>{"Outstanding money lent"}</small></article>
                <article class="metric-card"><span>{"To repay"}</span><strong class="negative">{money(total_payable)}</strong><small>{"Outstanding money borrowed"}</small></article>
                <article class="metric-card"><span>{"Net position"}</span><strong class={if total_receivable>=total_payable{"positive"}else{"negative"}}>{money(total_receivable-total_payable)}</strong><small>{"Receivables minus payables"}</small></article>
              </section>
              <div class="two-column lending-layout">
                <section class="surface">
                  <div class="section-head"><div><h2>{"Add a lending record"}</h2><p>{"Keep every amount and repayment tied to a person."}</p></div></div>
                  <form class="entry-form" onsubmit={add_khata}>
                    <label>{"Person"}<input required={true} maxlength="80" placeholder="Who is this with?" value={(*khata_person).clone()} oninput={Callback::from({let s=khata_person.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
                    <label>{"Direction"}<select value={(*khata_direction).clone()} onchange={Callback::from({let s=khata_direction.clone();move|e:Event|s.set(e.target_unchecked_into::<web_sys::HtmlSelectElement>().value())})}><option value="owed-to-me">{"I lent money"}</option><option value="i-owe">{"I borrowed money"}</option></select></label>
                    <label>{"Amount"}<input required={true} type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="0.00" value={(*khata_amount).clone()} oninput={Callback::from({let s=khata_amount.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
                    <label>{"Date"}<input type="date" value={(*khata_date).clone()} onchange={Callback::from({let s=khata_date.clone();move|e:Event|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
                    <label>{"Due date (optional)"}<input type="date" value={(*khata_due_date).clone()} onchange={Callback::from({let s=khata_due_date.clone();move|e:Event|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
                    <label>{"Note (optional)"}<input maxlength="180" placeholder="What was it for?" value={(*khata_note).clone()} oninput={Callback::from({let s=khata_note.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
                    <button class="primary-button form-submit">{icon("plus")}{"Save record"}</button>
                  </form>
                  <div class="subsection">
                    <h3>{"Split a shared amount"}</h3><p class="muted">{"Divide a shared expense between two or three people."}</p>
                    <form class="entry-form" onsubmit={add_split}>
                      <label>{"Total amount"}<input required={true} type="number" min="0.01" step="0.01" value={(*split_amount).clone()} oninput={Callback::from({let s=split_amount.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
                      <label>{"People"}<input required={true} placeholder="Ali, Sara" value={(*split_names).clone()} oninput={Callback::from({let s=split_names.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
                      <button class="secondary-button">{"Create split"}</button>
                    </form>
                  </div>
                </section>
                <section class="surface">
                  <div class="section-head"><div><h2>{"People"}</h2><p>{format!("{} contacts with recorded balances",person_totals.len())}</p></div></div>
                  {if person_totals.is_empty(){html!{<div class="empty-state compact">{"People appear here when you add a lending record."}</div>}}else{html!{<div class="person-balances">{for person_totals.iter().map(|(name,receivable,payable)|html!{
                    <div class="person-balance"><div><strong>{name}</strong><small>{if *receivable>0.0&&*payable>0.0{"Both directions"}else if *receivable>0.0{"They owe you"}else{"You owe them"}}</small></div><div class="person-balance-values">{if *receivable>0.0{html!{<span class="positive">{money(*receivable)}</span>}}else{Html::default()}}{if *payable>0.0{html!{<span class="negative">{money(*payable)}</span>}}else{Html::default()}}</div></div>
                  })}</div>}}}
                </section>
              </div>
              <section class="surface lending-records">
                <div class="section-head"><div><h2>{"Lending records"}</h2><p>{"Track repayments and see what remains outstanding."}</p></div><input class="search" placeholder="Search people or notes" value={(*khata_search).clone()} oninput={Callback::from({let s=khata_search.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></div>
                <div class="lending-filters"><select value={(*khata_filter).clone()} onchange={Callback::from({let s=khata_filter.clone();move|e:Event|s.set(e.target_unchecked_into::<web_sys::HtmlSelectElement>().value())})}><option value="all">{"All records"}</option><option value="owed-to-me">{"Money I lent"}</option><option value="i-owe">{"Money I borrowed"}</option><option value="pending">{"Outstanding"}</option><option value="settled">{"Settled"}</option></select></div>
                {if visible_khata.is_empty(){html!{<div class="empty-state">{"No matching lending records. Add a record above to get started."}</div>}}else{html!{<div class="khata-list">{for visible_khata.iter().rev().map(|entry|{
                  let remaining=(entry.amount-entry.paid).max(0.0);
                  let pct=if entry.amount>0.0{(entry.paid/entry.amount*100.0).clamp(0.0,100.0)}else{0.0};
                  let selected=*payment_entry==entry.id;
                  let entry_id=entry.id.clone();
                  let open_id=payment_entry.clone();
                  let open_amount=payment_amount.clone();
                  let open_note=payment_note.clone();
                  let close_id=payment_entry.clone();
                  let add_payment=add_khata_payment.clone();
                  let overdue=!entry.due_date.is_empty()&&parse_record_date(&entry.due_date).map(|d|d<Local::now().date_naive()).unwrap_or(false)&&remaining>0.005;
                  html!{<article class="khata-record">
                    <div class="khata-record-head"><div><strong>{&entry.person}</strong><small>{if entry.direction=="owed-to-me"{"You lent"}else{"You borrowed"} }{" · "}{&entry.date}{if !entry.note.is_empty(){format!(" · {}",entry.note)}else{String::new()}}</small></div><div class="khata-amount"><strong class={if entry.direction=="owed-to-me"{"positive"}else{"negative"}}>{money(remaining)}</strong><small>{if remaining<=0.005{"Settled".to_string()}else{format!("{} of {} repaid",money(entry.paid),money(entry.amount))}}</small></div></div>
                    <div class="meter khata-meter"><i style={format!("width:{pct}%")}></i></div>
                    <div class="khata-record-foot"><span>{if overdue{html!{<em class="overdue-label">{"Overdue"}</em>}}else if !entry.due_date.is_empty(){html!{<span class="due-label">{format!("Due {}",entry.due_date)}</span>}}else{html!{<span class="due-label">{format!("{} payment(s)",entry.payments.len())}</span>}}}</span>
                      {if remaining>0.005{html!{<button class="text-button" type="button" onclick={Callback::from(move |_|{open_id.set(entry_id.clone());open_amount.set(String::new());open_note.set(String::new());})}>{"Record payment"}</button>}}else{html!{<span class="settled-label">{"Fully repaid"}</span>}}}
                    </div>
                    {if selected{html!{<form class="payment-form" onsubmit={add_payment}>
                      <label>{"Payment amount"}<input required={true} type="number" min="0.01" step="0.01" max={remaining.to_string()} placeholder={format!("Up to {}",money(remaining))} value={(*payment_amount).clone()} oninput={Callback::from({let s=payment_amount.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
                      <label>{"Note (optional)"}<input maxlength="120" placeholder="Repayment note" value={(*payment_note).clone()} oninput={Callback::from({let s=payment_note.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
                      <button class="primary-button">{"Save payment"}</button>
                      <button class="quiet-button" type="button" onclick={Callback::from(move |_|close_id.set(String::new()))}>{"Cancel"}</button>
                    </form>}}else{Html::default()}}
                    {if !entry.payments.is_empty(){html!{<details class="payment-history"><summary>{format!("{} payment(s) recorded",entry.payments.len())}</summary><div class="payment-history-list">{for entry.payments.iter().rev().map(|payment|html!{
                      <div class="payment-history-row"><div><strong>{money(payment.amount)}</strong><small>{&payment.date}{if !payment.note.is_empty(){format!(" · {}",payment.note)}else{String::new()}}</small></div></div>
                    })}</div></details>}}else{Html::default()}}
                  </article>}
                })}</div>}}}
              </section>
            </>}
          } else {
            html!{<section class="surface page-surface"><div class="section-head"><div><h2>{"Reports"}</h2><p>{"Monthly totals from your saved transactions"}</p></div></div><div class="report-total"><span>{"Income"}</span><strong class="positive">{money(income)}</strong><span>{"Expenses"}</span><strong class="negative">{money(expenses)}</strong><span>{"Savings transfers"}</span><strong>{money(savings)}</strong><span>{"Net cash flow"}</span><strong>{money(net)}</strong></div>{category_list(&data.transactions)}</section>}
          }}
          <footer>{"Your records stay in this browser. Export a backup before clearing site data. Monetra does not connect to banks or move money."}</footer>
        </div>
      </main>
    </div>
    }
}

fn icon(name: &str) -> Html {
    let path = match name {
        "ledger" => "M5 3h14a2 2 0 0 1 2 2v16H7a4 4 0 0 1-4-4V5a2 2 0 0 1 2-2z M7 21V7a2 2 0 0 0-2-2 M10 8h7 M10 12h7 M10 16h5",
        "grid" => "M3 3h7v7H3z M14 3h7v7h-7z M14 14h7v7h-7z M3 14h7v7H3z",
        "arrows" => "M4 7h15m-4-4 4 4-4 4M20 17H5m4-4-4 4 4 4",
        "wallet" => "M3 6.5A2.5 2.5 0 0 1 5.5 4H20v16H5.5A2.5 2.5 0 0 1 3 17.5z M3 8h17 M15 13h2",
        "target" => "M12 22a10 10 0 1 0-10-10 10 10 0 0 0 10 10z M12 17a5 5 0 1 0-5-5 5 5 0 0 0 5 5z M12 12l6-6",
        "chart" => "M3 3v18h18 M7 14v-3 M12 14V6 M17 14V9",
        "users" => "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75",
        "plus" => "M12 5v14 M5 12h14",
        "download" => "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3",
        "upload" => "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M17 8l-5-5-5 5 M12 3v12",
        _ => "M4 12h16",
    };
    html!{<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={path}/></svg>}
}
fn spent_form(amount: UseStateHandle<String>, category: UseStateHandle<String>, date: UseStateHandle<String>, note: UseStateHandle<String>, submit: Callback<SubmitEvent>) -> Html {
    html!{<form class="entry-form transaction-form" onsubmit={submit}>
        <label>{"Amount"}<input required={true} type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="0.00" value={(*amount).clone()} oninput={Callback::from({let s=amount.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
        <label>{"What did you spend on?"}<input required={true} maxlength="60" placeholder="Fare, food, groceries…" value={(*category).clone()} oninput={Callback::from({let s=category.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
        <label>{"Date"}<input required={true} type="date" value={(*date).clone()} onchange={Callback::from({let s=date.clone();move|e:Event|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
        <label>{"Note (optional)"}<input maxlength="180" placeholder="Add a detail" value={(*note).clone()} oninput={Callback::from({let s=note.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
        <button class="primary-button form-submit">{icon("plus")}{"Save spent"}</button>
    </form>}
}
fn lending_form(person: UseStateHandle<String>, amount: UseStateHandle<String>, date: UseStateHandle<String>, due: UseStateHandle<String>, note: UseStateHandle<String>, submit: Callback<SubmitEvent>) -> Html {
    html!{<form class="entry-form" onsubmit={submit}>
        <label>{"Person"}<input required={true} maxlength="80" placeholder="Who was it with?" value={(*person).clone()} oninput={Callback::from({let s=person.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
        <label>{"Amount"}<input required={true} type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="0.00" value={(*amount).clone()} oninput={Callback::from({let s=amount.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
        <label>{"Date"}<input type="date" value={(*date).clone()} onchange={Callback::from({let s=date.clone();move|e:Event|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
        <label>{"Due date (optional)"}<input type="date" value={(*due).clone()} onchange={Callback::from({let s=due.clone();move|e:Event|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
        <label class="field-wide">{"Note (optional)"}<input maxlength="180" placeholder="What was it for?" value={(*note).clone()} oninput={Callback::from({let s=note.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
        <button class="primary-button form-submit">{"Save record"}</button>
    </form>}
}
fn transaction_form(kind: UseStateHandle<String>, amount: UseStateHandle<String>, category: UseStateHandle<String>, date: UseStateHandle<String>, note: UseStateHandle<String>, submit: Callback<SubmitEvent>) -> Html {
    html!{<form class="entry-form transaction-form" onsubmit={submit}>
        <label>{"Type"}<select value={(*kind).clone()} onchange={Callback::from({let s=kind.clone();move|e:Event|s.set(e.target_unchecked_into::<web_sys::HtmlSelectElement>().value())})}><option value="expense">{"Expense"}</option><option value="income">{"Income"}</option><option value="savings">{"Savings transfer"}</option></select></label>
        <label>{"Amount"}<input required={true} type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="0.00" value={(*amount).clone()} oninput={Callback::from({let s=amount.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
        <label>{"Category"}<input required={true} maxlength="60" placeholder="Groceries" value={(*category).clone()} oninput={Callback::from({let s=category.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
        <label>{"Date"}<input required={true} type="date" value={(*date).clone()} onchange={Callback::from({let s=date.clone();move|e:Event|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
        <label class="field-wide">{"Note (optional)"}<input maxlength="180" placeholder="What was this for?" value={(*note).clone()} oninput={Callback::from({let s=note.clone();move|e:InputEvent|s.set(e.target_unchecked_into::<HtmlInputElement>().value())})}/></label>
        <button class="primary-button form-submit">{icon("plus")}{"Save transaction"}</button>
    </form>}
}
fn transaction_table(items: Vec<Transaction>, delete: Callback<String>) -> Html {
    if items.is_empty() { return html!{<div class="empty-state">{"No transactions yet. Add your first record to see it here."}</div>} }
    html!{<div class="table-scroll"><table><thead><tr><th>{"Date"}</th><th>{"Description"}</th><th>{"Category"}</th><th class="right">{"Amount"}</th><th></th></tr></thead><tbody>{for items.into_iter().map(|t|{
        let id=t.id.clone();let del=delete.clone();html!{<tr><td class="date-cell">{&t.date}</td><td><strong>{if t.note.is_empty(){t.kind.label()}else{&t.note}}</strong><small>{t.kind.label()}</small></td><td>{&t.category}</td><td class={classes!("right","amount",match &t.kind{TxKind::Income=>"positive",TxKind::Expense=>"negative",TxKind::Savings=>"neutral"})}>{format!("{}{}",if t.kind==TxKind::Income{"+ "}else{"− "},money(t.amount))}</td><td><button class="delete-button" aria-label="Delete transaction" onclick={Callback::from(move |_|{let ok=web_sys::window().and_then(|w|w.confirm_with_message("Delete this transaction?").ok()).unwrap_or(false);if ok{del.emit(id.clone())}})}>{"Remove"}</button></td></tr>}
    })}</tbody></table></div>}
}
fn category_list(items: &[Transaction]) -> Html {
    let mut totals: Vec<(String,f64)> = Vec::new();
    for t in items.iter().filter(|t|t.kind==TxKind::Expense&&month(&t.date)==current_month()) {
        if let Some((_,v))=totals.iter_mut().find(|(c,_)|c.eq_ignore_ascii_case(&t.category)){*v+=t.amount}else{totals.push((t.category.clone(),t.amount))}
    }
    totals.sort_by(|a,b|b.1.total_cmp(&a.1));
    let max=totals.first().map(|x|x.1).unwrap_or(1.0);
    if totals.is_empty(){return html!{<div class="empty-state compact">{"Category totals appear after you record expenses."}</div>}}
    html!{<div class="category-list">{for totals.iter().take(6).map(|(name,value)|html!{<div class="category-item"><div class="row-between"><span>{name}</span><strong>{money(*value)}</strong></div><div class="meter"><i style={format!("width:{}%",value/max*100.0)}></i></div></div>})}</div>}
}
fn people_balances(items: &[KhataEntry]) -> Vec<(String, f64, f64)> {
    let mut people: Vec<(String, f64, f64)> = Vec::new();
    for entry in items {
        let remaining=(entry.amount-entry.paid).max(0.0);
        let mut found=None;
        for (index,(name,_,_)) in people.iter().enumerate() {
            if name.eq_ignore_ascii_case(&entry.person) { found=Some(index); break; }
        }
        if let Some(index)=found {
            if entry.direction=="owed-to-me" { people[index].1+=remaining; } else { people[index].2+=remaining; }
        } else if entry.direction=="owed-to-me" {
            people.push((entry.person.clone(),remaining,0.0));
        } else {
            people.push((entry.person.clone(),0.0,remaining));
        }
    }
    people.sort_by(|a,b|(b.1+b.2).total_cmp(&(a.1+a.2)));
    people
}


#[cfg(target_arch = "wasm32")]
fn main() {
    yew::Renderer::<App>::new().render();
}

#[cfg(not(target_arch = "wasm32"))]
fn main() {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imports_lendlog_records_and_repayment_history() {
        let backup = serde_json::json!([{
            "id":"record-1","type":"lent","name":"Sara","amount":1200.0,"paid_amount":450.0,
            "date":"18/12/2026","due_date":"25/12/2026","note":"Tickets",
            "payments":[{"id":"payment-1","amount":450.0,"date":"19/12/2026","note":"First part"}]
        }]);
        let records = import_khata(Some(&backup)).expect("LendLog record should import");
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].person, "Sara");
        assert_eq!(records[0].direction, "owed-to-me");
        assert_eq!(records[0].paid, 450.0);
        assert_eq!(records[0].payments.len(), 1);
    }

    #[test]
    fn aggregates_both_directions_for_each_person() {
        let records = vec![
            KhataEntry{id:"1".into(),person:"Ali".into(),direction:"owed-to-me".into(),amount:100.0,paid:25.0,date:today(),note:String::new(),due_date:String::new(),payments:Vec::new()},
            KhataEntry{id:"2".into(),person:"ali".into(),direction:"i-owe".into(),amount:40.0,paid:10.0,date:today(),note:String::new(),due_date:String::new(),payments:Vec::new()},
        ];
        let totals=people_balances(&records);
        assert_eq!(totals.len(),1);
        assert_eq!(totals[0].1,75.0);
        assert_eq!(totals[0].2,30.0);
    }
}