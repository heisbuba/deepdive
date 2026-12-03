import { api } from "./api.js";
import { $, esc, fmtBytes, tagPicker } from "./ui.js";

const TYPES = /^image\/(png|jpeg|webp)$/;

async function makeThumb(file) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 400 / bmp.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/webp", 0.8));
    return { blob, width: bmp.width, height: bmp.height };
  } catch {
    return { blob: null, width: null, height: null };
  }
}

export function initUpload({ getTags, createTag, onDone }) {
  const dlg = $("#upDlg");
  const input = $("#files");
  const drop = $("#drop");
  const list = $("#fileList");
  const go = $("#goUpload");
  const err = $("#upErr");
  const selected = new Set();
  let items = [];
  let maxFile = 10 * 1024 * 1024;
  let busy = false;

  const picker = tagPicker($("#upTags"), { getTags, selected, onChange() {}, onCreate: createTag });

  const render = () => {
    list.innerHTML = items
      .map(
        (
          it,
        ) => `<li><div class="top"><span>${esc(it.file.name)}</span><span class="dim">${esc(it.error || (it.done ? "Done" : fmtBytes(it.file.size)))}</span></div>
<div class="meter"><div style="width:${Math.round(it.pct * 100)}%"></div></div></li>`,
      )
      .join("");
    const pending = items.filter((it) => !it.done).length;
    go.disabled = busy || !pending;
    go.textContent = pending ? `Upload ${pending} chart${pending > 1 ? "s" : ""}` : "Upload";
  };

  const add = (files) => {
    err.textContent = "";
    for (const file of files) {
      if (!TYPES.test(file.type)) err.textContent = `${file.name}: only PNG, JPG or WebP files.`;
      else if (file.size > maxFile)
        err.textContent = `${file.name} is larger than ${fmtBytes(maxFile)}.`;
      else items.push({ file, pct: 0, done: false, error: "" });
    }
    render();
  };

  const send = async (it) => {
    const { blob, width, height } = await makeThumb(it.file);
    const form = new FormData();
    form.append("file", it.file);
    if (blob) form.append("thumb", blob, "thumb.webp");
    if (width) {
      form.append("width", width);
      form.append("height", height);
    }
    form.append("tags", JSON.stringify([...selected]));
    await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/images");
      xhr.upload.onprogress = (e) => {
        it.pct = e.loaded / e.total;
        render();
      };
      xhr.onload = () => {
        if (xhr.status === 201) return resolve();
        if (xhr.status === 401) location.href = "/login";
        let msg = "upload failed";
        try {
          msg = JSON.parse(xhr.responseText).error || msg;
        } catch {}
        reject(new Error(msg));
      };
      xhr.onerror = () => reject(new Error("network error"));
      xhr.send(form);
    });
    it.pct = 1;
    it.done = true;
  };

  const open = async () => {
    items = [];
    selected.clear();
    err.textContent = "";
    picker.render();
    render();
    dlg.showModal();
    try {
      maxFile = (await api.usage()).maxFileBytes;
      $("#upLimit").textContent = `PNG, JPG or WebP, up to ${fmtBytes(maxFile)} each`;
    } catch {}
  };

  go.onclick = async () => {
    busy = true;
    err.textContent = "";
    render();
    for (const it of items.filter((x) => !x.done)) {
      it.error = "";
      try {
        await send(it);
      } catch (e) {
        it.error = e.message;
        err.textContent = e.message;
      }
      render();
    }
    busy = false;
    render();
    if (items.every((it) => it.done)) {
      dlg.close();
      onDone();
    }
  };

  input.onchange = () => {
    add(input.files);
    input.value = "";
  };
  drop.onkeydown = (e) =>
    (e.key === "Enter" || e.key === " ") && (e.preventDefault(), input.click());
  drop.ondragover = (e) => (e.preventDefault(), drop.classList.add("over"));
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    add(e.dataTransfer.files);
  };
  $("#upClose").onclick = $("#upCancel").onclick = () => dlg.close();
  document.addEventListener("paste", async (e) => {
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    if (!dlg.open) await open();
    add(files);
  });

  return { open };
}
