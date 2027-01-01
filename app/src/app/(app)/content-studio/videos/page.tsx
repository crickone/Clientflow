import { redirect } from "next/navigation";

/**
 * Retired per-type video list — mirrors `/content-studio/images`. Everything
 * lives in the unified Content Studio hub filtered to Videos.
 */
export default function ContentStudioVideosRedirect() {
  redirect("/content-studio?type=video");
}
