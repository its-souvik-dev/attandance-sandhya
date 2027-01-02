import Image from "next/image";
import logo from "@/assets/logo.png";
import logoWhite from "@/assets/logo-white.png";
import mark from "@/assets/mark.png";
import { COMPANY } from "@/lib/company";

/** The full company logo. `onDark` is the white version, for navy backgrounds. */
export const Logo = ({ onDark = false, className }: { onDark?: boolean; className?: string }) => <Image src={onDark ? logoWhite : logo} alt={COMPANY} unoptimized priority className={className} />;

/** The S on its own, where the name is written next to it. */
export const LogoMark = ({ className }: { className?: string }) => <Image src={mark} alt="" unoptimized priority className={className} />;
