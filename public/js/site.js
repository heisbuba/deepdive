import { redirectIfSignedIn } from "./guest.js";
import { $ } from "./ui.js";

redirectIfSignedIn();

// Close the mobile menu after picking a link
$(".mobile-menu").onclick = (event) => {
  if (event.target.closest("a")) event.currentTarget.hidePopover();
};

// SLIDER 

const AUTO_SLIDE_MILLISECONDS = 5000;

const slider = document.querySelector("[data-chart-slider]");
const track = slider.querySelector(".slider-track");
const slideCount = track.children.length;
const dots = [...slider.querySelectorAll(".slider-dots button")];

let isHovered = false;
let autoSlideTimer;

const currentIndex = () => Math.round(track.scrollLeft / track.clientWidth);

const showSlide = (index) => {
  const wrappedIndex = (index + slideCount) % slideCount;
  track.scrollTo({ left: wrappedIndex * track.clientWidth });
};

const restartAutoSlide = () => {
  clearInterval(autoSlideTimer);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  autoSlideTimer = setInterval(() => {
    if (!isHovered && !document.hidden) showSlide(currentIndex() + 1);
  }, AUTO_SLIDE_MILLISECONDS);
};

// Mark the dot of the visible slide
track.addEventListener(
  "scroll",
  () => dots.forEach((dot, index) => dot.toggleAttribute("aria-current", index === currentIndex())),
  { passive: true },
);
dots[0].setAttribute("aria-current", "true");

slider.querySelector(".slider-previous").onclick = () => showSlide(currentIndex() - 1);
slider.querySelector(".slider-next").onclick = () => showSlide(currentIndex() + 1);
dots.forEach((dot, index) => (dot.onclick = () => showSlide(index)));

track.addEventListener("keydown", (event) => {
  if (event.key === "ArrowLeft") showSlide(currentIndex() - 1);
  if (event.key === "ArrowRight") showSlide(currentIndex() + 1);
});

// Pause while the pointer is over the slider, and restart the countdown after any interaction
slider.onpointerenter = () => (isHovered = true);
slider.onpointerleave = () => (isHovered = false);
slider.addEventListener("pointerdown", restartAutoSlide);
slider.addEventListener("keydown", restartAutoSlide);

restartAutoSlide();
