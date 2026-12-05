import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';
import { expect, type Page } from '@playwright/test';

export interface TestImage {
  path: string;
  name: string;
  type: string;
}

function drawLogo(ctx: SKRSContext2D, w: number, h: number, background: string | null) {
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.fillStyle = '#e03030';
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, Math.min(w, h) * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#3050e0';
  ctx.fillRect(w * 0.05, h * 0.1, w * 0.15, h * 0.8);
}

/** Small logos in each format the app opens, a large one, and a file that isn't an image. */
export async function makeTestImages(dir: string) {
  mkdirSync(dir, { recursive: true });
  const write = (name: string, type: string, bytes: Buffer | string): TestImage => {
    const path = join(dir, name);
    writeFileSync(path, bytes);
    return { path, name, type };
  };
  const small = (background: string | null) => {
    const c = createCanvas(300, 200);
    drawLogo(c.getContext('2d'), 300, 200, background);
    return c;
  };
  const large = createCanvas(3000, 1500);
  drawLogo(large.getContext('2d'), 3000, 1500, '#ffffff');
  return {
    png: write('logo.png', 'image/png', await small('#ffffff').encode('png')),
    transparentPng: write('logo-transparent.png', 'image/png', await small(null).encode('png')),
    jpeg: write('logo.jpg', 'image/jpeg', await small('#ffffff').encode('jpeg', 92)),
    webp: write('logo.webp', 'image/webp', await small('#ffffff').encode('webp', 92)),
    largePng: write('logo-large.png', 'image/png', await large.encode('png')),
    text: write('notes.txt', 'text/plain', 'Not an image.\n'),
  };
}

/** Builds a File in the page from a file on disk. */
async function fileHandle(page: Page, image: TestImage) {
  return page.evaluateHandle(
    ({ b64, name, type }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], name, { type }));
      return dt;
    },
    { b64: readFileSync(image.path).toString('base64'), name: image.name, type: image.type },
  );
}

export async function dropFile(page: Page, image: TestImage) {
  const dataTransfer = await fileHandle(page, image);
  await page.dispatchEvent('[data-testid=drop-zone]', 'dragover', { dataTransfer });
  await page.dispatchEvent('[data-testid=drop-zone]', 'drop', { dataTransfer });
}

export async function pasteFile(page: Page, image: TestImage) {
  const dataTransfer = await fileHandle(page, image);
  await page.evaluate((dt) => document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true })), dataTransfer);
}

/** Waits for the image to open and returns what the page says about it. */
export async function openedImage(page: Page, name: string) {
  await expect(page.getByTestId('image-info')).toContainText(name);
  const canvas = page.getByTestId('image');
  const attr = async (n: string) => (await canvas.getAttribute(`data-${n}`)) ?? '';
  return {
    format: await attr('format'),
    width: Number(await attr('width')),
    height: Number(await attr('height')),
    originalWidth: Number(await attr('original-width')),
    originalHeight: Number(await attr('original-height')),
    transparent: (await attr('transparent')) === 'true',
    info: (await page.getByTestId('image-info').textContent()) ?? '',
  };
}

/** RGBA of one pixel of a canvas on the page. */
export function canvasPixel(page: Page, testId: string, x: number, y: number): Promise<number[]> {
  return page.evaluate(
    ({ testId, x, y }) => {
      const c = document.querySelector<HTMLCanvasElement>(`[data-testid=${testId}]`)!;
      return [...c.getContext('2d')!.getImageData(x, y, 1, 1).data];
    },
    { testId, x, y },
  );
}

/** Every pixel of a canvas on the page, moved out as base64: quicker than canvasPixels for a large canvas. */
export async function canvasImage(page: Page, testId: string): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const { width, height, base64 } = await page.getByTestId(testId).evaluate((c: HTMLCanvasElement) => {
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let text = '';
    for (let i = 0; i < data.length; i += 0x8000) text += String.fromCharCode(...data.subarray(i, i + 0x8000));
    return { width: c.width, height: c.height, base64: btoa(text) };
  });
  return { width, height, data: new Uint8ClampedArray(Buffer.from(base64, 'base64')) };
}

/** Every pixel of a canvas on the page. */
export async function canvasPixels(page: Page, testId: string): Promise<{ width: number; height: number; data: number[] }> {
  return page.evaluate((testId) => {
    const c = document.querySelector<HTMLCanvasElement>(`[data-testid=${testId}]`)!;
    return { width: c.width, height: c.height, data: [...c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data] };
  }, testId);
}
