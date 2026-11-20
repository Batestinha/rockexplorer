/** Key-sorted JSON: one spelling per value, whatever the property order. */
export function canonicalValue(value:unknown):string{
  if(value===null||typeof value!=='object')return JSON.stringify(value)??'null';
  if(Array.isArray(value))return '['+value.map(canonicalValue).join(',')+']';
  return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonicalValue((value as Record<string,unknown>)[key])).join(',')+'}';
}
