// Keep the 12-second practice exercise aligned with its own recorded take.
export const practiceSong = {id:"think",title:"I Used To Think",seconds:12} as const;
export const demoSongs = [
  {id:"love",title:"I Used To Think",seconds:45},
  {id:"kings",title:"3 Kings",seconds:45},
  {id:"harmony",title:"Skinny Thin",seconds:45},
] as const;
export type DemoId = typeof demoSongs[number]["id"] | typeof practiceSong.id;
