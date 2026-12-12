import { redirectIfSignedIn } from "./guest.js";
import { $ } from "./ui.js";

redirectIfSignedIn();

// Close the mobile menu after picking a link
$(".mobile-menu").onclick = (event) => {
  if (event.target.closest("a")) event.currentTarget.hidePopover();
};
