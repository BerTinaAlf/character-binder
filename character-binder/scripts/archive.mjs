import {ID, STORE, PACK, check, uuid, bind, findPerson, cleanActor, prepareImport,
  fileData, readFileData, summary, escapeHTML} from "./model.mjs";

export const isGM = user => user?.role === CONST.USER_ROLES.GAMEMASTER;
export const isPC = actor => actor?.type === "character" && !actor.pack;
const designated = () => game.users.getDesignatedUser(u => u.active && isGM(u));
const query = ID + ".request";
const notice = ID + ".refresh";
const flag = "flags." + STORE;
const world = () => game.world.id;
const linkHere = player => player?.links.find(link => link.world === world());
const linkedActor = card => card.refs.find(r => r.world === world())?.actor;
const localPC = card => game.actors.get(linkedActor(card));
let queue = Promise.resolve();
let usedIndex = false;
let refreshOnHandoff = false;
const pending = new Set();
const approvalMs = 115000;

function packForGM() {
  check(isGM(game.user), "需要正式 GM 管理角色档案。");
  const pack = game.packs.get(PACK);
  check(pack, "找不到共享档案库，请启用 Character Binder Data 并重新载入。");
  check(["PLAYER","TRUSTED","ASSISTANT"].every(role => ["NONE","INHERIT"].includes(pack.ownership[role])),
    "档案库的权限已更改，请先将所有非 GM 的合集库权限恢复为无。");
  return pack;
}

// Only short metadata is indexed. A full actor snapshot is loaded on demand.
async function catalog() {
  const pack = packForGM();
  const index = await pack.getIndex({fields: [flag + ".meta"]});
  // Writes are private to the active GM. Refresh an older GM's cache on handoff.
  if (refreshOnHandoff) {
    const documents = await pack.getDocuments();
    // A previous GM may have removed entries without broadcasting their private contents.
    const live = new Set(documents.map(doc => doc.id));
    for (const id of index.keys()) if (!live.has(id)) pack.delete(id); // Local cache only.
    for (const doc of documents) pack.set(doc.id, doc);
    refreshOnHandoff = false;
  }
  usedIndex = true;
  const db = {pack, people: [], cards: [], registry: null};
  for (const entry of index.values()) {
    const value = entry.flags?.[STORE]?.meta;
    if (!value) continue;
    const meta = JSON.parse(value);
    if (meta.kind === "people") {
      check(!db.registry, "档案库中存在多个玩家名册，请 GM 检查备份。");
      db.registry = entry._id;
      db.people = meta.people;
    } else if (meta.kind === "pc") db.cards.push({...meta, entryId: entry._id});
  }
  return db;
}

async function withUnlockedPack(pack, change) {
  const locked = pack.locked;
  if (locked) await pack.configure({locked: false});
  try {
    return await change();
  } finally {
    if (locked) await pack.configure({locked: true});
  }
}

async function write({pack}, id, meta, actor) {
  const flags = {meta: JSON.stringify(meta)};
  if (actor) flags.body = JSON.stringify(actor);
  await withUnlockedPack(pack, async () => {
    if (id) {
      const doc = await pack.getDocument(id);
      check(doc, "档案已不存在，请刷新。");
      await doc.update({flags: {[STORE]: flags}}, {render: false, broadcast: false});
      check(doc.flags[STORE]?.meta === flags.meta, "档案更新未完成，请刷新重试。");
    } else {
      const name = meta.kind === "people" ? "玩家名册" : "PC · " + meta.id.slice(0, 8);
      const doc = await pack.documentClass.create({name, flags: {[STORE]: flags}}, {pack: PACK, renderSheet: false, broadcast: false});
      check(doc, "档案创建失败。");
    }
  });
}

async function deleteCard(pack, card) {
  // Re-read the stored document, not just the GM's cached index, before permanent deletion.
  const [doc] = await pack.getDocuments({_id: card.entryId});
  const current = JSON.parse(doc?.flags?.[STORE]?.meta ?? "null");
  check(current?.kind === "pc" && current.id === card.id && current.person === card.person
    && current.savedAt === card.savedAt, "存档已变化，请刷新后重试。");
  await withUnlockedPack(pack, async () => {
    const removed = await doc.delete({render: false, broadcast: false});
    check(removed?.id === card.entryId, "存档未删除，请刷新后重试。");
  });
}

async function putCard(db, card, data) {
  const {entryId, ...meta} = card;
  await write(db, entryId, meta, data);
}

async function snapshot(db, card) {
  const doc = await db.pack.getDocument(card.entryId);
  const raw = doc?.flags?.[STORE]?.body;
  check(raw, "该角色没有可读取的存档。");
  return JSON.parse(raw);
}

function personFor(db, user, request) {
  if (isGM(user)) return db.people.find(p => p.id === request.person);
  return findPerson(db.people, world(), user.id);
}

function list(db, user, person) {
  const admin = isGM(user);
  const people = db.people.map(p => ({
    id: p.id, name: p.name, user: linkHere(p)?.user ?? "",
    count: db.cards.filter(c => c.person === p.id).length,
    worlds: p.links.map(link => link.world)
  }));
  const current = people.find(p => p.id === person?.id);
  const cards = db.cards.filter(c => c.person === current?.id).map(c => {
    const {entryId, refs, sourceId, ...info} = c;
    const actor = localPC(c);
    const visible = actor?.testUserPermission(user, "OWNER");
    return {...info, actor: visible ? actor.id : null, exists: !!actor};
  }).sort((a,b) => b.savedAt - a.savedAt);
  const result = {person: current ? {id: current.id, name: current.name, user: current.user} : null, cards};
  if (admin) result.people = people;
  return result;
}

async function tag(actor, card) {
  // A hint for other tools. Archive refs, never client-editable flags, establish identity.
  try {
    await actor.update({flags:{[ID]:{playerId:card.person, characterId:card.id}}});
  } catch (err) {
    console.warn("Character Binder | 角色已入册，但补写标记失败", err);
  }
}

async function savePC(db, person, user, request) {
  const actor = game.actors.get(request.actor);
  check(isPC(actor) && actor.testUserPermission(user, "OWNER"), "只能保存自己拥有的 PC。");
  const existing = db.cards.find(c => linkedActor(c) === actor.id);
  check(!existing || existing.person === person.id, "这张角色卡已归入其他玩家的档案。代操不会改变归属，请联系 GM。");
  if (existing) {
    check(existing.id === request.id && existing.savedAt === request.savedAt, "存档已更新，请刷新后确认覆盖。");
  } else {
    check(!request.id, "角色关联已变化，请刷新后重试。");
    const owners = game.users.players.filter(p => actor.testUserPermission(p, "OWNER"));
    check(isGM(user) || (owners.length === 1 && owners[0].id === user.id),
      "这张卡有多名控制者，请由 GM 首次指定归属。");
    check(isGM(user) || !actor.getFlag(ID, "characterId"), "此卡带有历史标记，请让 GM 确认后另存。");
  }
  const data = cleanActor(actor.toObject());
  const card = {
    ...existing, kind: "pc", id: existing?.id ?? uuid(), person: person.id,
    system: game.system.id, systemVersion: game.system.version,
    origin: game.world.title, savedAt: Date.now(), ...summary(data),
    refs: existing?.refs ?? [{world: world(), actor: actor.id}]
  };
  await putCard(db, card, data);
  await tag(actor, card);
  return {id: card.id};
}

async function restore(db, person, card, approved) {
  const account = game.users.get(linkHere(person)?.user);
  check(account && account.role > 0, "请先把该玩家档案绑定到本世界的账号。");
  check(card.system === game.system.id, "此 PC 来自不同规则系统。");
  check(!localPC(card), "本世界已有该 PC，未创建重复角色。");
  if (!account.can("ACTOR_CREATE") && !approved) return {approval: true, name: card.name, revision: card.savedAt};
  const data = prepareImport(await snapshot(db, card), account.id, person.id, card.id);
  check(data.type === "character", "仅能导入 PC。");
  const actor = await CONFIG.Actor.documentClass.create(data, {renderSheet: false, keepEmbeddedIds: true});
  check(actor, "角色创建被取消。");
  card.refs = [...card.refs.filter(r => r.world !== world()), {world: world(), actor: actor.id}];
  try { await putCard(db, card); }
  catch (err) {
    console.error("Character Binder | 新角色关联失败", err);
    throw new Error("角色已经创建，但档案关联失败。请 GM 检查档案库，勿重复导入。");
  }
  return {actor: actor.id};
}

async function perform(request, user, approved = false) {
  check(isGM(game.user) && game.user.id === designated()?.id, "请联系当前在线的主 GM。");
  check(user?.active && user.role > 0, "账号当前不可用。");
  const admin = isGM(user);
  const db = await catalog();
  const person = personFor(db, user, request);
  if (request.op === "list") return list(db, user, person);
  if (request.op === "bind" && admin) {
    const account = game.users.get(request.user);
    check(account?.role > 0, "找不到账号。");
    const selected = bind(db.people, world(), account, request.target, request.before);
    await write(db, db.registry, {kind: "people", people: db.people});
    return {person: selected?.id};
  }
  check(person && person.id === request.person, "请先让 GM 绑定当前账号，或刷新已变更的档案。");
  if (request.op === "save") return savePC(db, person, user, request);
  if (request.op === "file" && admin) {
    const file = readFileData(request.raw, game.system.id);
    const card = {kind:"pc", id:uuid(), person:person.id, sourceId:file.sourceId, system:game.system.id,
      systemVersion:file.systemVersion, origin:file.origin, savedAt:Date.now(), refs:[], ...summary(file.actor)};
    await putCard(db, card, file.actor);
    return {id:card.id};
  }
  const card = db.cards.find(c => c.id === request.id && c.person === person.id);
  check(card, "找不到此 PC，或你没有访问权限。");
  if (request.op === "export") return fileData(card, await snapshot(db, card));
  if (request.op === "restore" || request.op === "delete") {
    check(Number.isFinite(request.savedAt) && card.savedAt === request.savedAt, "存档已变化，请刷新后重试。");
    if (request.op === "restore") return restore(db, person, card, admin || approved);
    if (!admin && !approved) return {approval: true, person, card};
    await deleteCard(db.pack, card);
    if (admin) notifyAccount(linkHere(person)?.user);
    return {};
  }
  if (request.op === "move" && admin) {
    const target = db.people.find(p => p.id === request.target);
    check(target && target.id !== person.id, "请选择其他档案。");
    card.person = target.id;
    await putCard(db, card);
    if (localPC(card)) await tag(localPC(card), card);
    return {};
  }
  throw new Error("无权执行此操作。");
}

function serial(request, user, approved) {
  const operation = queue.then(() => perform(request, game.users.get(user.id), approved));
  queue = operation.catch(() => {});
  return operation;
}

export function deleteDialog(person, card, requester) {
  const applying = !isGM(game.user);
  const title = requester ? "删除申请" : applying ? "申请删除存档" : "删除存档";
  const action = requester ? "批准删除" : applying ? "发送申请" : "永久删除";
  const who = requester ? `玩家「${escapeHTML(requester.name)}」申请删除` : applying ? "向 GM 申请删除" : "确定删除";
  const owner = requester?.name === person.name ? "自己" : `「${escapeHTML(person.name)}」`;
  return {
    window: {title: "Character Binder · " + title}, position: {width: 440},
    content: `<p>${who}${owner}角色册中的 <strong>${escapeHTML(card.name)}</strong>？</p>
      <p>${escapeHTML(card.origin)} · ${escapeHTML(new Date(card.savedAt).toLocaleString())}</p>
      <p>这份共享存档将从所有世界的角色册中移除，无法撤销。各世界已有的角色卡和账号绑定会保留。</p>`,
    yes: {label: action, icon: applying ? "fa-solid fa-paper-plane" : "fa-solid fa-trash", type: "button"},
    no: {label: requester ? "拒绝" : "取消", default: true}
  };
}

// The Foundry query context supplies the requester. No user ID from the payload authorizes a request.
async function respond(request, {user}) {
  check(isGM(game.user) && request && typeof request.op === "string", "无效的角色册请求。");
  const result = await serial(request, user);
  if (!result.approval) return result;
  check(!pending.has(user.id), "已有申请等待 GM 确认。");
  pending.add(user.id);
  let timer;
  try {
    const started = Date.now();
    const removing = request.op === "delete";
    const options = removing ? deleteDialog(result.person, result.card, user) : {
      window: {title: "Character Binder · 导入申请"},
      content: "<p>" + escapeHTML(user.name) + " 希望将「" + escapeHTML(result.name) + "」带入当前世界并获得控制权。</p>",
      yes: {label: "允许导入"}, no: {label: "拒绝"}
    };
    const allowed = await foundry.applications.api.DialogV2.confirm({
      ...options,
      render: (_, dialog) => { timer ??= setTimeout(() => dialog.close(), approvalMs); }
    });
    check(Date.now() - started < approvalMs, "申请已超时，请重新发起。");
    check(allowed, removing ? "GM 未批准删除。" : "GM 未批准此次导入。");
    return await serial(request, user, true);
  } finally {
    clearTimeout(timer);
    pending.delete(user.id);
  }
}

export function registerQueries(refresh) {
  Hooks.on("userConnected", user => {
    if (isGM(user) && usedIndex) refreshOnHandoff = true;
  });
  CONFIG.queries[query] = async (payload, context) => {
    const result = await respond(payload, context);
    if (["restore","save","bind","file","move","delete"].includes(payload.op)) refresh();
    return result;
  };
  CONFIG.queries[notice] = (_, {user}) => { if (isGM(user)) refresh(); return true; };
}

export function notifyAccount(id) {
  const user = game.users.get(id);
  if (isGM(game.user) && user?.active && !user.isSelf)
    user.query(notice, {}, {timeout: 4000}).catch(() => {});
}

export async function request(payload) {
  const gm = designated();
  check(gm, "请等一位正式 GM 上线后再打开共享角色册。");
  if (gm.id === game.user.id) return respond(payload, {user:game.user});
  check(game.user.hasPermission("QUERY_USER"), "请 GM 在权限设置中允许玩家查询用户（Query User）。");
  return gm.query(query, payload, {timeout: ["restore","delete"].includes(payload.op) ? approvalMs + 5000 : 25000});
}
