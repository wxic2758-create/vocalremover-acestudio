export const demoSongs = [
  {id:"think", title:"I Used To Think", genre:"Pop", seconds:12},
  {id:"halo", title:"Halo", genre:"Female pop", seconds:8},
  {id:"dusk", title:"Dusk", genre:"Male pop", seconds:8},
  {id:"ember", title:"Ember", genre:"Rock", seconds:8},
  {id:"prism", title:"Prism", genre:"Dance", seconds:8},
  {id:"lilac", title:"Lilac", genre:"Piano ballad", seconds:8},
] as const;
export type DemoId = typeof demoSongs[number]["id"];
