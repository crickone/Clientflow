import { redirect } from "next/navigation";

/**
 * Retired per-type blog list — mirrors `/content-studio/images`. Everything
 * lives in the unified Content Studio hub filtered to Blogs.
 */
export default function ContentStudioBlogsRedirect() {
  redirect("/content-studio?type=blog");
}
