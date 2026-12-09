import { api } from "./api.js";
import { $, formatBytes, fromTemplate } from "./ui.js";
import { setupPicker } from "./setup-picker.js";

const IMAGE_TYPES = /^image\/(png|jpeg|webp)$/;
const HASH_CHECK_BATCH = 90; // matches the server's per-request limit

// SHA-256 of the file as hex; null where the browser offers no crypto (insecure context)
const hashFile = async (file) => {
  try {
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
};

async function makeThumbnail(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 400 / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.8));
    return { blob, width: bitmap.width, height: bitmap.height };
  } catch {
    return { blob: null, width: null, height: null };
  }
}

export function initUpload({ getSetups, createSetup, onDone }) {
  const dialog = $("#uploadDialog");
  const fileInput = $("#fileInput");
  const dropZone = $("#dropZone");
  const fileList = $("#fileList");
  const uploadButton = $("#uploadButton");
  const errorMessage = $("#uploadError");
  let queue = [];
  let maxFileBytes = Infinity;
  let busy = false;
  let checking = false; // hashing and duplicate check in progress

  const picker = setupPicker($("#uploadSetups"), {
    getSetups,
    onChange() {},
    onCreate: createSetup,
  });

  const fileRow = (entry) => {
    const row = fromTemplate("#fileRowTemplate", {
      name: entry.file.name,
      status: entry.error || entry.skip || (entry.done ? "Done" : formatBytes(entry.file.size)),
    });
    row.querySelector(".meter > div").style.width = `${Math.round(entry.progress * 100)}%`;
    const uploadAnyway = row.querySelector("[data-anyway]");
    uploadAnyway.hidden = !entry.skip || busy;
    uploadAnyway.onclick = () => {
      entry.skip = "";
      render();
    };
    return row;
  };

  const render = () => {
    fileList.replaceChildren(...queue.map(fileRow));
    const pending = queue.filter((entry) => !entry.done && !entry.skip).length;
    uploadButton.disabled = busy || checking || !pending;
    uploadButton.textContent = pending ? `Upload ${pending} chart${pending > 1 ? "s" : ""}` : "Upload";
  };

  // Marks files that repeat an earlier one in the batch or already sit in the library
  const flagDuplicates = async (entries) => {
    const seen = new Set(queue.filter((entry) => !entries.includes(entry) && entry.hash).map((entry) => entry.hash));
    const fresh = [];
    for (const entry of entries) {
      entry.hash = await hashFile(entry.file);
      if (!entry.hash) continue;
      if (seen.has(entry.hash)) entry.skip = "Already in this batch";
      else {
        seen.add(entry.hash);
        fresh.push(entry);
      }
    }
    for (let from = 0; from < fresh.length; from += HASH_CHECK_BATCH) {
      const batch = fresh.slice(from, from + HASH_CHECK_BATCH);
      try {
        const { duplicates } = await api.checkHashes(batch.map((entry) => entry.hash));
        for (const entry of batch) if (duplicates.includes(entry.hash)) entry.skip = "Already in your library";
      } catch {} // the check is a convenience; uploading still works without it
    }
  };

  const add = async (files) => {
    errorMessage.textContent = "";
    const added = [];
    for (const file of files) {
      if (!IMAGE_TYPES.test(file.type)) {
        errorMessage.textContent = `${file.name}: only PNG, JPG or WebP files.`;
      } else if (file.size > maxFileBytes) {
        errorMessage.textContent = `${file.name} is larger than ${formatBytes(maxFileBytes)}.`;
      } else added.push({ file, hash: null, skip: "", progress: 0, done: false, error: "" });
    }
    queue.push(...added);
    checking = true;
    render();
    await flagDuplicates(added);
    checking = false;
    render();
  };

  const send = async (entry) => {
    const { blob, width, height } = await makeThumbnail(entry.file);
    const form = new FormData();
    form.append("file", entry.file);
    if (blob) form.append("thumb", blob, "thumb.webp");
    if (width) {
      form.append("width", width);
      form.append("height", height);
    }
    if (entry.hash) form.append("hash", entry.hash);
    form.append("setups", JSON.stringify(picker.selected()));
    await new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("POST", "/api/images");
      request.upload.onprogress = (event) => {
        entry.progress = event.loaded / event.total;
        render();
      };
      request.onload = () => {
        if (request.status === 201) return resolve();
        if (request.status === 401) location.href = "/login";
        let message = "upload failed";
        try {
          message = JSON.parse(request.responseText).error || message;
        } catch {}
        reject(new Error(message));
      };
      request.onerror = () => reject(new Error("network error"));
      request.send(form);
    });
    entry.progress = 1;
    entry.done = true;
  };

  const open = async () => {
    queue = [];
    errorMessage.textContent = "";
    picker.render();
    render();
    dialog.showModal();
    try {
      maxFileBytes = (await api.usage()).maxFileBytes;
      $("#uploadLimit").textContent = `PNG, JPG or WebP, up to ${formatBytes(maxFileBytes)} each`;
    } catch {}
  };

  uploadButton.onclick = async () => {
    busy = true;
    errorMessage.textContent = "";
    render();
    for (const entry of queue.filter((queued) => !queued.done && !queued.skip)) {
      entry.error = "";
      try {
        await send(entry);
      } catch (error) {
        entry.error = error.message;
        errorMessage.textContent = error.message;
      }
      render();
    }
    busy = false;
    render();
    if (queue.every((entry) => entry.done || entry.skip)) {
      dialog.close();
      onDone();
    }
  };

  fileInput.onchange = () => {
    add(fileInput.files);
    fileInput.value = "";
  };
  dropZone.onkeydown = (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    fileInput.click();
  };
  dropZone.ondragover = (event) => {
    event.preventDefault();
    dropZone.classList.add("dragover");
  };
  dropZone.ondragleave = () => dropZone.classList.remove("dragover");
  dropZone.ondrop = (event) => {
    event.preventDefault();
    dropZone.classList.remove("dragover");
    add(event.dataTransfer.files);
  };
  document.addEventListener("paste", async (event) => {
    const files = [...(event.clipboardData?.files ?? [])].filter((file) =>
      file.type.startsWith("image/"),
    );
    if (!files.length) return;
    if (!dialog.open) await open();
    await add(files);
  });

  return { open };
}
