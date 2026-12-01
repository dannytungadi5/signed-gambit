import { CONTRACT } from "./core";
import { playView } from "./play";
import { verifyView } from "./verify";
import { qdayView } from "./qday";
import { landingView } from "./landing";

const app = document.getElementById("app")!;
document.getElementById("contract")!.textContent = CONTRACT;
function route() {
  const [, page = "", arg] = location.hash.split("/");
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("on", (a as HTMLAnchorElement).hash === `#/${page}` || (page === "" && (a as HTMLAnchorElement).hash === "#/")));
  app.innerHTML = "";
  app.className = page === "" ? "wide" : page === "play" ? "play" : "";
  window.scrollTo(0, 0);
  if (page === "verify") verifyView(app, arg);
  else if (page === "qday") qdayView(app);
  else if (page === "play") playView(app);
  else landingView(app);
}
window.addEventListener("hashchange", route);
route();
