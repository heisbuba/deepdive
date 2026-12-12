import { api, thumbUrl } from "./api.js";
import { $, fromTemplate, showErrors } from "./ui.js";
import { initShell } from "./shell.js";
import { confirmDanger } from "./confirm-dialog.js";

initShell();

let retentionDays = 30;
let items = [];

const daysLeft = (deletedAt) =>
  Math.max(0, retentionDays - Math.floor((Date.now() / 1000 - deletedAt) / 86400));

const trashCard = (item) => {
  const days = daysLeft(item.deleted_at);
  const card = fromTemplate("#trashCardTemplate", {
    thumbnail: thumbUrl(item.id),
    title: item.title || item.symbol || item.filename,
    timeframe: item.timeframe || "",
    expiry: `Deletes in ${days} day${days === 1 ? "" : "s"}`,
  });
  card.dataset.id = item.id;
  return card;
};

const render = () => {
  $("#chartGrid").replaceChildren(...items.map(trashCard));
  $("#emptyState").hidden = items.length > 0;
  $("#emptyTrashButton").hidden = !items.length;
  $("#trashNote").textContent = `Charts are deleted for good after ${retentionDays} days.`;
};

const load = async () => {
  const data = await api.trashList();
  items = data.images;
  retentionDays = data.retentionDays;
  render();
};

const run = (task) =>
  showErrors($("#errorMessage"), async () => {
    await task();
    await load();
  });

$("#chartGrid").onclick = async (event) => {
  const button = event.target.closest("button");
  const id = button?.closest(".chart-card")?.dataset.id;
  if (!id) return;
  if (button.dataset.action === "restore") run(() => api.restore(id));
  if (
    button.dataset.action === "purge" &&
    (await confirmDanger({
      title: "Delete this chart permanently?",
      message: "This cannot be undone.",
      confirmLabel: "Delete",
    }))
  ) {
    run(() => api.purge(id));
  }
};

$("#emptyTrashButton").onclick = async () => {
  const confirmed = await confirmDanger({
    title: "Empty the trash?",
    message: "Everything in the trash is deleted permanently. This cannot be undone.",
    confirmLabel: "Empty trash",
  });
  if (confirmed) run(() => api.emptyTrash());
};

addEventListener("dd:reconnected", load);
addEventListener("dd:library-updated", load);
load();
