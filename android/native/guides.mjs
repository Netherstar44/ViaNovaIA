import { mkdir, writeFile } from "node:fs/promises";
import { seoPages } from "../../shared/seo-content.ts";
const output = new URL("./build/generated/vianova/assets/", import.meta.url);
await mkdir(output, {recursive:true});
await writeFile(new URL("guides.json",output),JSON.stringify(seoPages.map(({h1,intro,sections,faqs})=>({h1,intro,sections,faqs}))));
