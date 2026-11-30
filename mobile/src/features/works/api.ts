import { createWorksApi } from "@scripta/shared";
import { request } from "../../core/api";

export const { fetchWork, fetchWorkStats, fetchWorkCharacters, fetchWorkCast, fetchRecentAwards, fetchReadNext } = createWorksApi(request);
