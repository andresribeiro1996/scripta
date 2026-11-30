import { LocalizedError } from "./i18n/index.js";

export class EmailUnverifiedError extends LocalizedError {
  constructor() {
    super("auth.emailUnverified");
  }
}
