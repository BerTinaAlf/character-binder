import {ID, MAX_SIZE, escapeHTML as h, check, readFileData} from "./model.mjs";
import {isGM, isPC, registerQueries, request, notifyAccount, deleteDialog} from "./archive.mjs";
import {markup, icon, pcTitle, profileName, imagePath, option, matches} from "./view.mjs";

const {DialogV2} = foundry.applications.api;
const gm = () => isGM(game.user);
const inform = message => ui.notifications.info("Character Binder | " + h(message));
const warn = error => ui.notifications.warn("Character Binder | " + h(error.message ?? error));
const prompt = (title, content, label, read) => DialogV2.prompt({
  window: {title}, content, ok: {label, callback: (_, button) => read(button.form.elements)}
});
const confirm = (title, content, label) => DialogV2.confirm({
  window: {title}, content: "<p>" + content + "</p>", yes: {label}, no: {label:"取消"}
});
const profileOptions = (people, selected) => people.map(p => option(p.id, profileName(p), p.id === selected)).join("");
const choice = (name, title, options) => `<label>${title}<select name="${name}" required>${options}</select></label>`;
const pcList = () => game.actors.filter(a => isPC(a) && a.isOwner).sort((a,b)=>a.name.localeCompare(b.name));
const binding = (people, id) => people.find(p => p.user === id);
const send = (op, person, card) => request({op, person, id:card?.id, savedAt:card?.savedAt});

async function save(actor, preferred) {
  const data = await request({op:"list", person:preferred});
  const people = data.people ?? [];
  if (gm() && !people.length) {
    inform("请先为玩家绑定档案。");
    return openBinder("accounts");
  }
  check(gm() || data.person, "请 GM 先在「账号绑定」中关联你的档案。");
  const pcs = pcList();
  check(pcs.length, "角色目录中没有你可保存的 PC。");
  const owners = actor ? game.users.players.filter(u=>actor.testUserPermission(u,"OWNER")) : [];
  const suggested = people.find(p=>p.id === actor?.getFlag(ID,"playerId"))
    ?? (owners.length === 1 ? binding(people,owners[0].id) : null) ?? data.person;
  let person = data.person?.id;
  if (gm() || !actor) {
    const fields = (actor ? `<p>将「${h(actor.name)}」保存到玩家档案</p>` :
      choice("pc","当前世界的角色",pcs.map(a=>option(a.id,a.name+" · "+a.id.slice(0,5))).join("")))
      + (gm() ? choice("person","归属玩家",profileOptions(people,suggested?.id)) : "");
    const selected = await prompt("保存至角色册",fields,"保存",e=>({pc:e.pc?.value, person:e.person?.value}));
    if (!selected) return;
    actor ??= game.actors.get(selected.pc);
    person = selected.person ?? person;
  }
  check(actor && person, "请先选择角色和玩家档案。");
  const list = data.person?.id === person ? data : await request({op:"list",person});
  const previous = list.cards.find(c=>c.actor === actor.id);
  if (previous && !await confirm("更新存档",`以当前角色卡覆盖「${h(previous.name)}」在 ${h(previous.origin)} 保存的版本？本操作仅保留最新存档。`,"更新存档")) return;
  await request({op:"save",person,actor:actor.id,id:previous?.id,savedAt:previous?.savedAt});
  inform(previous ? "存档已更新。" : "角色已入册。");
  if (gm()) notifyAccount(list.person?.user);
  if (app?.rendered) {
    app.person = person;
    app.tab = "shelf";
    await app.refresh();
  }
}

async function share(card) {
  const line = pcTitle(card);
  if (!await confirm("展示给全团",`向全团展示「${h(card.name)}」的立绘和“${h(line)}”？`,"公开展示")) return;
  const literal = value => h(value).replaceAll("[", "［").replaceAll("]", "］").replaceAll("@", "＠");
  const content = `<div class="cb-chat"><img src="${h(imagePath(card.img))}" alt=""><p><strong>${literal(card.name)}</strong> · ${literal(line)}</p></div>`;
  await CONFIG.ChatMessage.documentClass.create({content, style:CONST.CHAT_MESSAGE_STYLES.OOC, whisper:[]});
}

async function preview(file) {
  check(file.system === game.system.id, "请在对应的规则系统中查看此角色卡。");
  // Detached, read-only native sheet. Neither the actor nor its embedded documents enter game.actors.
  const data = {...file.actor, _id:foundry.utils.randomID(), ownership:{default:2}};
  const actor = new CONFIG.Actor.documentClass(data);
  const sheet = actor.sheet;
  check(sheet, "当前系统没有可用的角色卡。");
  Object.defineProperties(sheet, {
    isEditable:{get:()=>false},
    title:{value:"[存档] " + sheet.title}
  });
  await sheet.render({force:true});
}

class Binder {
  person = "";
  tab = "shelf";
  filter = "";
  data = {};
  busy = false;
  revision = 0;

  constructor() {
    this.dialog = new DialogV2({
      id: ID, classes:[ID], position:{width:540,height:432},
      window:{title:"Character Binder",icon:"fa-solid fa-book-bookmark",resizable:true,minimizable:true},
      modal:false, form:{closeOnSubmit:false},
      content:'<div class="standard-form cb-app"></div>',
      buttons:[{
        action:"refresh", type:"button", label:"", tooltip:"刷新", class:"inline-control icon fa-solid fa-rotate",
        callback:(_,button)=>this.dispatch(button)
      }]
    });
    this.dialog.addEventListener("render",()=>this.draw());
  }

  get rendered() { return this.dialog.rendered; }

  async refresh(force=false) {
    if (!force && !this.rendered) return;
    // A later profile selection or GM notification may finish loading first.
    const revision = ++this.revision;
    let data, error;
    try {
      data = await request({op:"list", person:this.person});
      if (gm() && !data.person && data.people.length) {
        const selected = data.people.find(p=>p.user && game.users.get(p.user)?.active) ?? data.people[0];
        data = await request({op:"list",person:selected.id});
      }
    } catch (err) { error = err.message || String(err); }
    // Forced renders maximize the dialog. Let Foundry finish collapsing it first.
    while (force && this.dialog.minimized && this.dialog.element?.classList.contains("minimizing")) {
      await new Promise(requestAnimationFrame);
    }
    if (revision !== this.revision) return this.dialog;
    if (!error && gm() && !data.people.length) this.tab = "accounts";
    if (!error) this.person = data.person?.id ?? "";
    this.data = error ? {} : data;
    this.error = error;
    this.scroll = this.dialog.element?.querySelector(".cb-scroll")?.scrollTop ?? 0;
    return this.dialog.render({force});
  }

  draw() {
    const root = this.dialog.element.querySelector(".cb-app");
    root.innerHTML = markup(this.data, this.tab, this.filter, this.error);
    // Keep the dialog's refresh action in the toolbar, leaving the list its full height.
    root.querySelector(".cb-tools").append(this.dialog.element.querySelector(".form-footer"));
    root.addEventListener("click", e=>{
      const button = e.target.closest("[data-cb]");
      if (button) this.dispatch(button);
    });
    root.addEventListener("keydown", e=>{
      if (e.key === "Enter" && e.target.matches("input[type=search]")) e.preventDefault();
      if (["Enter"," "].includes(e.key) && e.target.matches("a[data-cb]")) {
        e.preventDefault();
        this.dispatch(e.target);
      }
    });
    root.addEventListener("error", e=>{
      if (e.target.tagName === "IMG" && !e.target.dataset.fallback) {
        e.target.dataset.fallback = "true";
        e.target.src = imagePath("");
      }
    },true);
    root.querySelector(".cb-person")?.addEventListener("change", e=>{
      this.person = e.target.value;
      this.filter = "";
      this.refresh();
    });
    root.querySelector("input[type=search]")?.addEventListener("input",e=>{
      this.filter = e.target.value;
      this.search(root);
    });
    this.search(root);
    const panel = root.querySelector(".cb-scroll");
    if (panel) panel.scrollTop = this.scroll;
  }

  search(root) {
    const cards = root.querySelectorAll("[data-card]");
    let count = 0;
    cards.forEach(el=>{
      el.hidden = !el.textContent.toLowerCase().includes(this.filter.trim().toLowerCase());
      if (!el.hidden) count++;
    });
    const hint = root.querySelector(".cb-no-match");
    if (hint) hint.hidden = count > 0;
  }

  async bindRow(row) {
    const user = game.users.get(row.dataset.user);
    const before = binding(this.data.people,user.id)?.id ?? "";
    const target = row.querySelector("select").value;
    if (before === target) return inform("该账号的绑定没有变化。");
    if (before && !await confirm("变更绑定",`更改「${h(user.name)}」的绑定？原存档仍保留，现有世界的控制权需单独调整。`,"确认变更")) return;
    const result = await request({op:"bind",user:user.id,before,target});
    if (result.person) this.person = result.person;
    notifyAccount(user.id);
    inform(target ? "已绑定 " + user.name : "已解除本世界绑定。");
    await this.refresh();
  }

  async upload() {
    const file = await prompt("读取跨服档案",
      '<p>请选择玩家交给你的 Character Binder JSON。只导入来源可信的角色。</p><input name="record" type="file" accept=".json,application/json" required>',
      "检查文件",e=>e.record.files[0]);
    if (!file) return;
    check(file.size <= MAX_SIZE, "请选择不超过 8 MB 的档案。");
    const raw = await file.text();
    const {actor,systemVersion} = readFileData(raw,game.system.id);
    const ok = await confirm("确认新建存档",`将「${h(actor.name)}」(${h(game.system.id)} ${h(systemVersion)}) 保存到「${h(this.data.person.name)}」？将分配新编号，不会覆盖旧卡。图片及模组资源需要另行提供。`,"保存到角色册");
    if (!ok) return;
    await request({op:"file",person:this.person,raw});
    notifyAccount(this.data.person.user);
    inform("已读取档案，可在角色册中带入世界。");
    await this.refresh();
  }

  async more(card) {
    const person = this.data.person;
    const buttons = [];
    if (card.system === game.system.id) buttons.push({action:"preview",label:"查看存档",icon:"fa-solid fa-eye"});
    buttons.push({action:"export", label:"导出 JSON",icon:"fa-solid fa-download"});
    const others = this.data.people?.filter(p=>p.id !== this.person);
    if (others?.length) buttons.push({action:"move",label:"转移归属",icon:"fa-solid fa-user-pen"});
    buttons.push({action:"delete",label:gm() ? "删除存档" : "申请删除",icon:"fa-solid fa-trash",type:"button"});
    buttons.push({action:"close",label:"关闭",default:true});
    const action = await DialogV2.wait({
      window:{title:"档案操作"}, position:{width:buttons.length > 4 ? 580 : 470},
      content:`<p><strong>${h(card.name)}</strong> · ${h(pcTitle(card))}</p>
        <p>${h(card.origin)} · ${h(new Date(card.savedAt).toLocaleString())}</p>`,buttons
    });
    if (action === "delete") {
      if (!await DialogV2.confirm(deleteDialog(person,card))) return;
      if (!gm()) inform("已请求 GM 批准删除。");
      await send("delete",person.id,card);
      inform(`已删除「${card.name}」的共享存档。`);
      return this.refresh();
    }
    if (action === "preview") return preview(await send("export",this.person,card));
    if (action === "export") {
      const file = await send("export",this.person,card);
      const name = card.name.replace(/[^\p{L}\p{N}_ -]/gu,"_").slice(0,60);
      foundry.utils.saveDataToFile(JSON.stringify(file),"application/json",`Character-Binder-${name}.json`);
    }
    if (action === "move") {
      const target = await prompt("转移档案归属",
        `<p>移动「${h(card.name)}」的整个存档。已有世界中的控制权限由 GM 单独调整。</p>`
        + choice("person","新的归属玩家",profileOptions(others)), "确认转移", e=>e.person.value);
      if (!target) return;
      await request({op:"move",id:card.id,person:this.person,target});
      notifyAccount(this.data.person.user);
      notifyAccount(others.find(p=>p.id===target)?.user);
      await this.refresh();
    }
  }

  async dispatch(button) {
    if (this.busy) return;
    this.busy = true;
    button.disabled = true;
    try {
      const op = button.dataset.cb ?? button.dataset.action;
      const id = button.closest("[data-card]")?.dataset.card;
      const card = this.data.cards?.find(c=>c.id === id);
      switch(op) {
        case "accounts": case "shelf": this.tab = op; this.filter = ""; await this.refresh(); break;
        case "refresh": await this.refresh(); break;
        case "bind": await this.bindRow(button.closest(".cb-row")); break;
        case "file": await this.upload(); break;
        case "save": await save(null,this.person); break;
        case "saveOne": await save(game.actors.get(card.actor),this.person); break;
        case "open": await game.actors.get(card.actor)?.sheet.render({force:true}); break;
        case "info": await preview(await send("export", this.person, card)); break;
        case "more": await this.more(card); break;
        case "share": await share(card); break;
        case "restore": {
          if (!gm() && !game.user.can("ACTOR_CREATE")) inform("已请求 GM 批准导入。");
          const result = await send("restore", this.person, card);
          inform("已带入当前世界。");
          if (gm()) notifyAccount(this.data.person.user);
          await this.refresh();
          if (result.actor) await game.actors.get(result.actor)?.sheet.render({force:true});
          break;
        }
      }
    } catch(err) { warn(err); }
    finally { this.busy = false; button.disabled = false; }
  }
}

let app;
function openBinder(tab) {
  app ??= new Binder();
  if (tab) app.tab = tab;
  return app.refresh(true);
}

Hooks.once("init",()=>{
  registerQueries(()=>app?.refresh());
  game.modules.get(ID).api = {open: openBinder, request};
});

Hooks.on("renderActorDirectory",(_,element)=>{
  const header = element.querySelector(".directory-header");
  if (!header || header.querySelector(".cb-launch")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "cb-launch";
  button.innerHTML = icon("book-bookmark") + " Character Binder · 角色册";
  button.addEventListener("click",()=>openBinder().catch(warn));
  header.append(button);
});

Hooks.on("getActorContextOptions",(directory,options)=>{
  if (directory.collection !== game.actors) return;
  const actor = li => game.actors.get(li.closest("[data-entry-id]")?.dataset.entryId);
  options.push({label:"保存至角色册", icon:"fa-solid fa-book-bookmark",
    visible:li=>isPC(actor(li)) && actor(li).isOwner,
    onClick:(_,li)=>save(actor(li),app?.person).catch(warn)});
});

const reminded = new Set();
async function suggest(user) {
  if (!gm() || game.users.activeGM?.id !== game.user.id || !user.active || user.isGM || reminded.has(user.id)) return;
  reminded.add(user.id);
  try {
    const {people} = await request({op:"list"});
    if (binding(people,user.id)) return;
    const candidates = matches(people,user);
    if (candidates.length && !app?.rendered) {
      const ok = await confirm("Character Binder · 同名档案",`「${h(user.name)}」有 ${candidates.length} 个同名档案。打开角色册核对身份并选择绑定？`,"查看绑定");
      if (ok) await openBinder("accounts");
    } else inform(user.name + " 尚未绑定档案，可在角色册的「账号绑定」中关联。");
    await app?.refresh();
  } catch(err) { warn(err); }
}
Hooks.once("ready",()=>game.users.players.filter(u=>u.active).forEach(suggest));
Hooks.on("userConnected",(user,active)=>{ if (active) suggest(user); });
