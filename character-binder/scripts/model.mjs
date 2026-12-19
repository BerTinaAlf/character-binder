export const ID = "character-binder";
export const STORE = ID + "-data";
export const PACK = STORE + ".archive";
export const MAX_SIZE = 8 * 1024 * 1024;
export const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, c =>
  ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"})[c]);

export function check(ok, message) {
  if (!ok) throw new Error(message);
}

// Works on LAN HTTP as well as secure origins.
export function uuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = bytes[6] & 15 | 64;
  bytes[8] = bytes[8] & 63 | 128;
  return Array.from(bytes, (n, i) => ([4,6,8,10].includes(i) ? "-" : "") + n.toString(16).padStart(2, "0")).join("");
}

export function findPerson(people, world, user) {
  return people.find(p => p.links.some(l => l.world === world && l.user === user));
}

export function bind(people, world, account, target, expected) {
  const before = findPerson(people, world, account.id);
  check((before?.id ?? "") === expected, "绑定关系已变化，请刷新后重试。");
  let next;
  if (target === "new") {
    next = {id: uuid(), name: account.name, links: []};
    people.push(next);
  } else if (target) {
    next = people.find(p => p.id === target);
    check(next, "找不到所选档案。");
    check(!next.links.some(l => l.world === world && l.user !== account.id), "此档案已绑定本世界的其他账号，请先解绑。");
  }
  if (before) before.links = before.links.filter(l => l.world !== world || l.user !== account.id);
  if (next) next.links.push({world, user: account.id});
  return next;
}

export function cleanActor(data) {
  // Never carry account ownership, root document identity or a previous link into a new world.
  const source = structuredClone(data);
  for (const key of ["_id", "_stats", "folder", "ownership", "permission", "sort", "pack", "uuid"]) delete source[key];
  if (source.flags) {
    delete source.flags[ID];
    if (source.flags.core) delete source.flags.core.sourceId;
  }
  if (source.prototypeToken) {
    delete source.prototypeToken._id;
    delete source.prototypeToken.actorId;
    delete source.prototypeToken.delta;
  }
  // Item IDs are referenced by other embedded documents. Keep them, but drop world-specific permissions.
  for (const item of source.items ?? []) {
    delete item.ownership;
    delete item.folder;
    delete item._stats;
    for (const effect of item.effects ?? []) delete effect._stats;
  }
  for (const effect of source.effects ?? []) delete effect._stats;
  return source;
}

export function prepareImport(actor, ownerId, playerId, characterId) {
  const data = cleanActor(actor);
  data.ownership = {default: 0, [ownerId]: 3};
  data.flags ??= {};
  data.flags[ID] = {playerId, characterId};
  return data;
}

export function summary(data) {
  const items = data.items ?? [];
  const classes = items.filter(i => i.type === "class");
  const level = classes.reduce((sum, c) => sum + (Number(c.system?.levels) || 0), 0);
  const title = classes.map(c => c.name).join(" / ");
  return {
    name: data.name, img: typeof data.img === "string" ? data.img : "",
    level: level || null, title
  };
}

export function fileData(card, actor) {
  return {format: ID, version: 1, characterId: card.id, system: card.system, systemVersion: card.systemVersion,
    world: card.origin, savedAt: card.savedAt, actor: cleanActor(actor)};
}

export function readFileData(raw, system) {
  check(typeof raw === "string" && new Blob([raw]).size <= MAX_SIZE, "角色档案超过 8 MB。");
  let parsed;
  try {
    parsed = JSON.parse(raw, (key, value) => {
      if (key.split(".").some(k => ["__proto__", "constructor", "prototype"].includes(k))) throw new Error();
      return value;
    });
  } catch { throw new Error("文件不是有效的角色档案 JSON。"); }
  check(parsed?.format === ID && parsed.version === 1, "请选择 Character Binder 导出的角色档案。");
  check(parsed.system === system, "此档案与当前世界的规则系统不同。");
  const a = parsed.actor;
  check(a?.type === "character" && typeof a.name === "string" && a.name.trim()
    && a.system && typeof a.system === "object" && !Array.isArray(a.system)
    && [a.items, a.effects].every(list => list == null || (Array.isArray(list) && list.every(i => i && typeof i === "object")))
    && (a.items ?? []).every(i => i.effects == null || (Array.isArray(i.effects) && i.effects.every(e=>e && typeof e === "object")))
    && (!a.flags || (typeof a.flags === "object" && !Array.isArray(a.flags))), "档案中的 PC 数据不完整。");
  return {
    actor: cleanActor(a),
    sourceId: typeof parsed.characterId === "string" ? parsed.characterId.slice(0,64) : "",
    origin: typeof parsed.world === "string" ? parsed.world.slice(0,120) : "外部档案",
    systemVersion: typeof parsed.systemVersion === "string" ? parsed.systemVersion.slice(0,40) : ""
  };
}

export function safeImage(src) {
  const value = String(src ?? "").trim();
  if (!value || /[\u0000-\u001f<>"'\\]/.test(value) || value.startsWith("//")
    || (/^[a-z][a-z\d+.-]*:/i.test(value) && !/^https?:\/\//i.test(value))) return "icons/svg/mystery-man.svg";
  return value;
}
