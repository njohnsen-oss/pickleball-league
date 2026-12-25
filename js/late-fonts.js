// The extra weights of the text font come from Google. The page used to wait
// for them with nothing on screen, so a phone on weak Wi-Fi looked at a blank
// page for as long as Google took to answer (Phase 31). Now the page shows
// right away with the weights the app carries itself, and the rest join in
// when they arrive. The links are marked media="print" so nothing waits.
document.querySelectorAll('link[data-late-font]').forEach((link) => {
  const use = () => { link.media = 'all'; };
  if (link.sheet) use();
  else link.addEventListener('load', use, { once: true });
});
