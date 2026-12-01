import { CONTRACT } from "./core";
import { playView } from "./play";
import { verifyView } from "./verify";
import { qdayView } from "./qday";

const app = document.getElementById("app")!;
document.getElementById("contract")!.textContent = CONTRACT;
function route() {
  const [, page = "play", arg] = location.hash.split("/");
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("on", (a as HTMLAnchorElement).hash === `#/${page}`));
  app.innerHTML = "";
  if (page === "verify") verifyView(app, arg);
  else if (page === "qday") qdayView(app);
  else playView(app);
}
window.addEventListener("hashchange", route);
route();
