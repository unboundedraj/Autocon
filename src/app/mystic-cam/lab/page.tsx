import { notFound } from "next/navigation";
import LabClient from "./LabClient";

/** Mask test page. Development only: a production build answers 404. */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <LabClient />;
}
