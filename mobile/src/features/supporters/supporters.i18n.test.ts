import assert from "node:assert/strict";
import { test } from "node:test";
import { en } from "../../i18n/messages/en";
import { supporters as enSupporters } from "../../i18n/messages/en/supporters";
import { supporters as ptSupporters } from "../../i18n/messages/pt-PT/supporters";

test("the supporter catalogs share one key set", () => {
  assert.deepEqual(Object.keys(ptSupporters).sort(), Object.keys(enSupporters).sort());
  assert.equal(en["supporters.label"], "Supports Atmyshelf");
});
