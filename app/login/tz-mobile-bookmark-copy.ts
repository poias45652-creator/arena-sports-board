type ClipboardWriter={writeText:(value:string)=>Promise<void>};

// Encoding these two characters also preserves the bookmark when copied
// through rich-text apps. The executable JavaScript remains identical.
export function mobileBookmarkCopyUrl(value:string):string{
  if(!value.startsWith('javascript:')||value.length>50000)return '';
  return value.replace(/_/g,'%5F').replace(/\*/g,'%2A');
}

export async function copyMobileBookmark(value:string,clipboard?:ClipboardWriter):Promise<'copied'|'manual'>{
  if(!value.startsWith('javascript:')||!clipboard?.writeText)return 'manual';
  try{
    await clipboard.writeText(value);
    return 'copied';
  }catch{return 'manual';}
}
