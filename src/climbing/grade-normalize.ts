/** Every boulder grade is read as Font with capital letters (6a → 6A, 7c/8a → 7C/8A), so a guide that prints lower
 * case never reads like French sport. V-scale and Roman numerals are converted to Font; a printed annotation round
 * the grade ("CS" for a sit start, "(drop-off)") stays as printed. A value that is not a recognisable boulder grade
 * (aid grades such as A0/A1, mixed "6c/A1 (7a+/b)") is returned unchanged, system included. The printed grade stays
 * in the source evidence; only the resolved record grade is normalised. */
export type Grade={system:string;value:string};
export const FONT_SYSTEM='Font';

/** The standard Hueco → Font table (user, 11-09), including the in-between grades. */
const V_SCALE:Record<string,string>={
  VB:'3','V0-':'4-','V0':'4','V0+':'4+',V1:'5',V2:'5+',V3:'6A','V3/4':'6A+',V4:'6B','V4/5':'6B+',V5:'6C','V5/6':'6C+',
  V6:'7A',V7:'7A+',V8:'7B','V8/9':'7B+',V9:'7C',V10:'7C+',V11:'8A',V12:'8A+',V13:'8B',V14:'8B+',V15:'8C',V16:'8C+',V17:'9A',
};
/** Roman numerals read as Font (user, 11-09); III+ follows the same rule. */
const ROMAN:Record<string,string>={III:'3','III+':'3+',IV:'4','IV+':'4+',V:'5','V+':'5+'};
/** Systems whose values are read as boulder grades. Any other explicitly stated system is left as stated. */
const READABLE=new Set(['','UNSPECIFIED','FONT','FONTAINEBLEAU','FB','V','V-SCALE','HUECO']);

const FONT_PART='[3-9](?:[abcABC])?[+-]?';
const FONT=new RegExp(`^${FONT_PART}(?:/(?:${FONT_PART}|[abcABC]\\+?|\\+))*$`);
const PAREN=/^(.*?)(\(.*\))$/s;

/** One whitespace-free token as Font, or undefined when it is not a boulder grade. */
function token(raw:string):string|undefined{
  const paren=PAREN.exec(raw);
  if(paren&&paren[1]){const core=token(paren[1]);return core===undefined?undefined:core+paren[2];}
  const cleaned=raw.replace(/[º°]+$/u,'').replace(/\.+$/u,'');
  if(!cleaned)return undefined;
  if(Object.hasOwn(ROMAN,cleaned))return ROMAN[cleaned];
  const v=cleaned.toUpperCase();
  if(/^V(?:B|\d{1,2}[+-]?|\d\/\d)$/.test(v)&&Object.hasOwn(V_SCALE,v))return V_SCALE[v];
  if(FONT.test(cleaned))return cleaned.toUpperCase();
  return undefined;
}
/** A grade as Font where it reads as a boulder grade; unchanged otherwise. Idempotent. */
export function normalizeGrade<T extends Grade|null|undefined>(grade:T):T{
  if(!grade)return grade;
  if(!READABLE.has(grade.system.trim().toUpperCase()))return grade;
  const words=grade.value.trim().split(/\s+/u);
  let converted:string|undefined,at=-1;
  for(let i=0;i<words.length;i++){const found=token(words[i]!);
    if(found===undefined)continue;
    if(at>=0)return grade; // Two grades in one value: not ours to choose.
    converted=found;at=i;}
  if(converted===undefined)return grade;
  // The other words may only be annotations: letters or a parenthetical, never another number or grade.
  if(words.some((word,i)=>i!==at&&!/^(?:[A-Za-zÀ-ÿ]+|\(.*\))$/u.test(word)))return grade;
  const value=words.map((word,i)=>i===at?converted:word).join(' ');
  if(grade.system===FONT_SYSTEM&&value===grade.value)return grade;
  return {...grade,system:FONT_SYSTEM,value} as T;
}
