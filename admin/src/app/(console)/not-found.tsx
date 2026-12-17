import Link from "next/link";
import { Compass } from "lucide-react";

export default function ConsoleNotFound() {
  return (
    <div className="fault">
      <span className="fault-icon" aria-hidden>
        <Compass size={20} strokeWidth={1.75} />
      </span>
      <h1>Page not found</h1>
      <p>The business or page you followed a link to is not here. It may have been purged, or the link is out of date.</p>
      <div className="fault-actions">
        <Link href="/gyms" className="btn btn--primary btn--md">
          All businesses
        </Link>
        <Link href="/" className="btn btn--secondary btn--md">
          Dashboard
        </Link>
      </div>
    </div>
  );
}
