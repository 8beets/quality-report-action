import { minutes } from "./minutes.js";

export const hours = (value: number): number => minutes(value) / 60;
