import { createReportsApi } from "@scripta/shared";
import { request } from "../../core/api";

export const { submitReport } = createReportsApi(request);
