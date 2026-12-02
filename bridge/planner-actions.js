import { compileAction } from "../site/rules.js";

export function registerActions(actions) {
  actions.register(compileAction({ availability: "bridge", callerOrigins: ["*"] }));
}
