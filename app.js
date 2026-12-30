/* GlowContacts by SWC JavaScript */
const state = {
  rawText: "",
  contacts: [],       // parsed contacts
  conflicts: [],      // groups where same number appears under different names
  multi: [],          // contacts that have multiple numbers to trim
  choices: {          // user choices
    byNumberPreferredName: {}, // map number -> chosen name
    byContactKeeps: {}         // map contact index -> Set(normNumber) the user keeps
  },
  cleaned: []
};

/* ---------- Utilities ---------- */

function normalisePhone(raw){
  if(!raw) return "";
  // remove spaces and punctuation, keep a single leading +
  let s = raw.trim()
    .replace(/[\u200B-\u200D\uFEFF]/g, "") // zero width safety
    .replace(/[()\s]/g, "")
    .replace(/-/g, "")
    .replace(/\./g, "");
  // convert 00 prefix to +
  if(s.startsWith("00")) s = "+" + s.slice(2);
  // keep leading + then digits only
  s = s.replace(/(?!^)\+/g, ""); // drop any extra plus signs
  s = s.replace(/[^\d+]/g, "");
  return s;
}

function unfoldLines(text){
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  for(let i=0;i<lines.length;i++){
    const line = lines[i];
    if(i>0 && (line.startsWith(" ") || line.startsWith("\t"))){
      out[out.length - 1] += line.slice(1);
    }else{
      out.push(line);
    }
  }
  return out;
}

function parseVCF(text){
  const lines = unfoldLines(text);
  const cards = [];
  let cur = null;

  for(const line of lines){
    if(line.toUpperCase().startsWith("BEGIN:VCARD")){
      cur = { fn:"", n:"", tels:[], emails:[], raw:[] };
    }else if(line.toUpperCase().startsWith("END:VCARD")){
      if(cur) cards.push(cur);
      cur = null;
    }else if(cur){
      cur.raw.push(line);
      // split property and value
      const idx = line.indexOf(":");
      if(idx === -1) continue;
      const prop = line.slice(0, idx).replace(/^[^.;:]+\./, "");
      const val = line.slice(idx + 1);
      const name = prop.split(";")[0].toUpperCase();

      if(name === "FN"){
        cur.fn = val.trim();
      }else if(name === "N"){
        cur.n = val.trim();
      }else if(name === "TEL"){
        cur.tels.push({
          raw: val.trim(),
          norm: normalisePhone(val),
          meta: prop.slice(4) // after TEL
        });
      }else if(name === "EMAIL"){
        cur.emails.push(val.trim());
      }
    }
  }
  return cards;
}

function countNumbers(contacts){
  return contacts.reduce((sum,c)=> sum + c.tels.length, 0);
}

/* Build conflict groups: number -> set of names that contain it */
function buildConflicts(contacts){
  const map = new Map(); // number -> {number, names: Map(name, [indices])}
  contacts.forEach((c, idx)=>{
    c.tels.forEach(t => {
      const key = t.norm;
      if(!key) return;
      if(!map.has(key)) map.set(key, { number: key, names: new Map() });
      const entry = map.get(key);
      const name = c.fn || c.n || "Unnamed";
      if(!entry.names.has(name)) entry.names.set(name, []);
      entry.names.get(name).push(idx);
    });
  });
  // keep only entries with more than one distinct name
  return Array.from(map.values()).filter(e => e.names.size > 1);
}

/* Build multi list for contacts that have more than one number */
function buildMulti(contacts){
  const out = [];
  contacts.forEach((c, idx)=>{
    if(c.tels.length > 1){
      out.push({ index: idx, name: c.fn || c.n || "Unnamed", numbers: c.tels.map(t=>t.norm) });
    }
  });
  return out;
}

/* ---------- Rendering ---------- */

const el = sel => document.querySelector(sel);

function showMetrics(){
  el("#metrics").hidden = false;
  el("#contactsBefore").textContent = state.contacts.length;
  el("#numbersBefore").textContent = countNumbers(state.contacts);
  el("#conflictsCount").textContent = state.conflicts.length;
}

function renderConflicts(){
  const wrap = el("#conflictsList");
  wrap.innerHTML = "";
  if(state.conflicts.length === 0){
    el("#conflictsPanel").hidden = true;
    return;
  }
  el("#conflictsPanel").hidden = false;

  state.conflicts.forEach((grp, i)=>{
    const div = document.createElement("div");
    div.className = "conflict";
    const choicesId = "conf_"+i;
    const numberPretty = grp.number;
    const names = Array.from(grp.names.keys());

    let html = "";
    html += `<h3>Number <span class="badge num">${numberPretty}</span></h3>`;
    html += `<div class="inline">`;
    names.forEach((name, nIdx)=>{
      const checked = nIdx === 0 ? "checked" : "";
      html += `<label class="choice"><input type="radio" name="${choicesId}" value="${encodeURIComponent(name)}" ${checked}/> <span class="badge">${escapeHtml(name)}</span></label>`;
    });
    html += `</div>`;
    div.innerHTML = html;
    wrap.appendChild(div);

    // default
    state.choices.byNumberPreferredName[grp.number] = names[0];
    div.addEventListener("change", e=>{
      if(e.target && e.target.name === choicesId){
        state.choices.byNumberPreferredName[grp.number] = decodeURIComponent(e.target.value);
      }
    });
  });
}

function renderMulti(){
  const wrap = el("#multiList");
  wrap.innerHTML = "";
  if(state.multi.length === 0){
    el("#multiPanel").hidden = true;
    return;
  }
  el("#multiPanel").hidden = false;

  state.multi.forEach(item=>{
    const div = document.createElement("div");
    div.className = "multi";
    let html = `<h3>${escapeHtml(item.name)}</h3>`;
    html += `<table class="table"><thead><tr><th>Keep</th><th>Number</th></tr></thead><tbody>`;
    item.numbers.forEach((num, idx)=>{
      const checked = idx === 0 ? "checked" : "";
      html += `<tr><td><input type="checkbox" class="checkbox" data-contact="${item.index}" data-num="${num}" ${checked}></td><td><span class="badge num">${num}</span></td></tr>`;
    });
    html += `</tbody></table>`;
    div.innerHTML = html;
    wrap.appendChild(div);

    // defaults
    if(!state.choices.byContactKeeps[item.index]) state.choices.byContactKeeps[item.index] = new Set();
    state.choices.byContactKeeps[item.index].add(item.numbers[0]);
  });

  wrap.addEventListener("change", e=>{
    const t = e.target;
    if(t && t.classList.contains("checkbox")){
      const idx = Number(t.getAttribute("data-contact"));
      const num = t.getAttribute("data-num");
      if(!state.choices.byContactKeeps[idx]) state.choices.byContactKeeps[idx] = new Set();
      if(t.checked) state.choices.byContactKeeps[idx].add(num);
      else state.choices.byContactKeeps[idx].delete(num);
    }
  });
}

function updateAfterMetrics(){
  el("#exportPanel").hidden = false;
  el("#contactsAfter").textContent = state.cleaned.length;
  el("#numbersAfter").textContent = countNumbers(state.cleaned);
}

/* ---------- Clean up and export ---------- */

function applyCleanup(){
  // deep clone contacts
  const contacts = state.contacts.map(c => ({
    fn: c.fn, n: c.n, emails: [...c.emails],
    tels: c.tels.map(t=>({ raw:t.raw, norm:t.norm, meta:t.meta }))
  }));

  // resolve conflicts across contacts by number
  const numberOwner = new Map(); // number -> preferred name
  for(const [num, name] of Object.entries(state.choices.byNumberPreferredName)){
    numberOwner.set(num, name);
  }

  // remove numbers from contacts that are not the chosen owner
  contacts.forEach(c => {
    const name = c.fn || c.n || "Unnamed";
    c.tels = c.tels.filter(t => {
      if(!t.norm) return false;
      if(!numberOwner.has(t.norm)) return true; // nothing to do for unique numbers
      return numberOwner.get(t.norm) === name;
    });
  });

  // trim multiple numbers inside each contact based on user choice
  contacts.forEach((c, idx)=>{
    const keepSet = state.choices.byContactKeeps[idx];
    if(keepSet){
      c.tels = c.tels.filter(t => keepSet.has(t.norm));
    }else if(c.tels.length > 1){
      // if user did not choose, keep the first
      c.tels = [c.tels[0]];
    }
  });

  // remove contacts that ended up with zero numbers
  const cleaned = contacts.filter(c => c.tels.length > 0);

  // generate VCF text version 3.0 for compatibility
  const vcfParts = [];
  cleaned.forEach(c => {
    const fn = c.fn || c.n || "Unnamed";
    const n = c.n && c.n !== "" ? c.n : `${fn};;;;`;
    vcfParts.push("BEGIN:VCARD");
    vcfParts.push("VERSION:3.0");
    vcfParts.push("FN:" + escapeVCardText(fn));
    vcfParts.push("N:" + n);
    c.tels.forEach(t => {
      // Keep meta if present, else default to TYPE=CELL
      const meta = t.meta && t.meta.trim() ? t.meta : ";TYPE=CELL";
      vcfParts.push("TEL" + meta + ":" + t.raw.replace(/\r?\n/g,"").trim());
    });
    c.emails.forEach(e => vcfParts.push("EMAIL;TYPE=INTERNET:" + e));
    vcfParts.push("END:VCARD");
  });
  const vcfText = vcfParts.join("\r\n");

  state.cleaned = cleaned;

  // make blob link
  const blob = new Blob([vcfText], {type: "text/vcard;charset=utf-8"});
  const url = URL.createObjectURL(blob);
  const a = el("#downloadLink");
  a.href = url;
  a.hidden = false;

  updateAfterMetrics();

  // notes
  el("#exportNotes").textContent = "Import the cleaned file back into iCloud Contacts to update your address book. Consider backing up first by exporting another vCard.";
}

/* ---------- DOM helpers ---------- */

function escapeHtml(s){
  return s.replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function escapeVCardText(s){
  // escape commas semicolons and backslashes per vCard rules
  return s.replace(/\\/g,"\\\\").replace(/\n/g,"\\n").replace(/,/g,"\\,").replace(/;/g,"\\;");
}

/* ---------- Boot and events ---------- */

function resetAll(){
  state.rawText = "";
  state.contacts = [];
  state.conflicts = [];
  state.multi = [];
  state.choices = { byNumberPreferredName:{}, byContactKeeps:{} };
  state.cleaned = [];

  el("#metrics").hidden = true;
  el("#conflictsPanel").hidden = true;
  el("#multiPanel").hidden = true;
  el("#exportPanel").hidden = true;
  el("#fileMeta").textContent = "";
  el("#downloadLink").hidden = true;
  el("#conflictsList").innerHTML = "";
  el("#multiList").innerHTML = "";
  el("#exportNotes").textContent = "";
  el("#fileInput").value = "";
}

async function readFile(file){
  const text = await file.text();
  handleVCF(text, file.name, file.size);
}

function handleVCF(text, name, size){
  state.rawText = text;
  state.contacts = parseVCF(text);
  state.conflicts = buildConflicts(state.contacts);
  state.multi = buildMulti(state.contacts);
  showMetrics();
  renderConflicts();
  renderMulti();
  el("#exportPanel").hidden = false;
  el("#fileMeta").textContent = `Loaded ${name} ${Math.round(size/1024)} KB with ${state.contacts.length} contacts`;
  updateAfterMetrics();
}

document.addEventListener("DOMContentLoaded", () => {
  resetAll();
  el("#fileInput").addEventListener("change", e => {
    const f = e.target.files[0];
    if(f) readFile(f);
  });

  const dz = document.getElementById("dropzone");
  dz.addEventListener("dragover", e => { e.preventDefault(); dz.classList.add("hover"); });
  dz.addEventListener("dragleave", e => { dz.classList.remove("hover"); });
  dz.addEventListener("drop", e => {
    e.preventDefault();
    dz.classList.remove("hover");
    const f = e.dataTransfer.files[0];
    if(f) readFile(f);
  });

  el("#loadSample").addEventListener("click", () => {
    handleVCF(SAMPLE_VCF, "sample.vcf", SAMPLE_VCF.length);
  });

  el("#applyBtn").addEventListener("click", applyCleanup);
  el("#resetBtn").addEventListener("click", resetAll);
});

/* ---------- Sample VCF for demo ---------- */
const SAMPLE_VCF = `BEGIN:VCARD
VERSION:3.0
FN:Alex Tan
N:Tan;Alex;;;
TEL;TYPE=CELL:+65 9123 4567
TEL;TYPE=HOME:91234567
EMAIL;TYPE=INTERNET:alex@example.com
END:VCARD
BEGIN:VCARD
VERSION:3.0
FN:A Tan
N:Tan;A;;;
TEL;TYPE=CELL:+65 9123 4567
END:VCARD
BEGIN:VCARD
VERSION:3.0
FN:Priya Kumar
N:Kumar;Priya;;;
TEL;TYPE=CELL:+65 8888 7777
TEL;TYPE=WORK:+65 9999 0000
END:VCARD
BEGIN:VCARD
VERSION:3.0
FN:Wei Ling
N:Wei;Ling;;;
TEL;TYPE=CELL:0091 98765 43210
END:VCARD
`;
