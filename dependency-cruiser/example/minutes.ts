// CI scans the example, and expects one finding: these files import each other.
import { hours } from "./hours.js";

export const minutes = (value: number): number => (value < 0 ? hours(-value) : value * 60);
