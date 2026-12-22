import { handleImageJob } from "@/sse/handlers/imageJobs.js";
import { withBodyCap, MAX_MEDIA_BODY_BYTES } from "../../_shared/bodyCap.js";

export const POST = withBodyCap(async (request) => {
  return handleImageJob(request);
}, MAX_MEDIA_BODY_BYTES);
