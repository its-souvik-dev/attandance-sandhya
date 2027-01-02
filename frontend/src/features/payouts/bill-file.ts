import logo from "@/assets/logo.png";
import { formatMoney } from "@/lib/money";
import { saveFile } from "@/lib/save-file";
import { dateHere, formatCalendarDate, formatDuration, MINUTE } from "@/lib/time";
import type { Bill } from "@/services/api/client";
import { pdfOf } from "./pdf";

/** The same lines on screen and in the file. */
export const linesOf = (bill: Bill): [string, number][] => [["Work pay", bill.workPay], ...(bill.foodCost === null ? [] : [["Food cost", bill.foodCost] as [string, number]])];
export const factsOf = (bill: Bill): [string, string][] => [
  ["Name", bill.person.fullName], ["Employee ID", bill.person.employeeCode], ...(bill.person.jobTitle ? [["Job title", bill.person.jobTitle] as [string, string]] : []),
  ["Work date", formatCalendarDate(bill.workDate, { weekday: "long", day: "numeric", month: "long", year: "numeric" })], ["Approved hours", formatDuration(bill.minutes * MINUTE)],
  ...(bill.note ? [["Work done", bill.note] as [string, string]] : []),
];

// A4 at 200 dots per inch.
const [WIDTH, HEIGHT, MARGIN] = [1654, 2339, 150];
const [INK, GREY, LINE, BLUE] = ["#00133f", "#535f78", "#d3dcea", "#0057e6"];
const LOGO_WIDTH = 620;

function wrap(context: CanvasRenderingContext2D, value: string, width: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of value.split(/\s+/)) {
    // A word longer than the line is broken, letter by letter.
    let rest = word;
    while (rest) {
      const next = line ? `${line} ${rest}` : rest;
      if (context.measureText(next).width <= width) { line = next; break; }
      if (line) { lines.push(line); line = ""; continue; }
      const letters = [...rest];
      let fits = 1;
      while (fits < letters.length && context.measureText(letters.slice(0, fits + 1).join("")).width <= width) fits++;
      lines.push(letters.slice(0, fits).join(""));
      rest = letters.slice(fits).join("");
    }
  }
  return line ? [...lines, line] : lines;
}

/** Drawn rather than typeset, so names in any script and the rupee sign come out as they do on screen. */
function draw(bill: Bill, image: HTMLImageElement) {
  const canvas = Object.assign(document.createElement("canvas"), { width: WIDTH, height: HEIGHT });
  const context = canvas.getContext("2d")!;
  const family = getComputedStyle(document.body).fontFamily;
  const right = WIDTH - MARGIN;
  // Every position is passed in: these draw at y and say how much taller than one line the text was.
  const write = (value: string, x: number, y: number, size: number, { weight = 400, colour = INK, align = "left" as CanvasTextAlign, width = right - MARGIN } = {}) => {
    context.font = `${weight} ${size}px ${family}`;
    context.fillStyle = colour;
    context.textAlign = align;
    const lines = wrap(context, value, width);
    lines.forEach((line, i) => context.fillText(line, x, y + i * size * 1.4));
    return (lines.length - 1) * size * 1.4;
  };
  const rule = (y: number, colour = LINE, height = 2) => { context.fillStyle = colour; context.fillRect(MARGIN, y, right - MARGIN, height); };

  context.fillStyle = "#fff";
  context.fillRect(0, 0, WIDTH, HEIGHT);
  const logoHeight = (LOGO_WIDTH * image.naturalHeight) / image.naturalWidth;
  context.drawImage(image, MARGIN, 130, LOGO_WIDTH, logoHeight);
  write("Payout bill", right, 210, 34, { colour: GREY, align: "right" });
  write(bill.code, right, 266, 44, { weight: 600, align: "right" });
  let y = 130 + logoHeight + 50;
  rule(y, BLUE, 6);
  y += 90;
  for (const [label, value] of factsOf(bill)) {
    write(label, MARGIN, y, 32, { colour: GREY });
    const taller = write(value, 560, y, 32, { width: right - 560 });
    y += taller + 66;
  }
  y += 40;
  rule(y);
  for (const [label, amount] of linesOf(bill)) {
    y += 76;
    write(label, MARGIN, y, 36);
    write(formatMoney(amount), right, y, 36, { align: "right" });
    y += 38;
    rule(y);
  }
  y += 104;
  write("Total payout", MARGIN, y, 44, { weight: 600 });
  write(formatMoney(bill.total), right, y, 60, { weight: 600, align: "right" });
  rule(HEIGHT - 170);
  write(`${bill.company}. Created by ${bill.createdBy} on ${formatCalendarDate(dateHere(Date.parse(bill.createdAt)))}`, MARGIN, HEIGHT - 114, 28, { colour: GREY });
  return canvas;
}

export async function downloadBill(bill: Bill) {
  const picture = Object.assign(new Image(), { src: logo.src });
  await Promise.all([document.fonts.ready, picture.decode()]);
  const image = await new Promise<Blob | null>((done) => draw(bill, picture).toBlob(done, "image/jpeg", 0.92));
  if (!image) throw new Error("The bill could not be prepared. Try again.");
  const name = `payout-${bill.code}-${bill.person.employeeCode}.pdf`;
  saveFile(pdfOf(new Uint8Array(await image.arrayBuffer()), { width: WIDTH, height: HEIGHT, title: `Payout bill ${bill.code}` }), name);
  return name;
}
