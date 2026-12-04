// Shared public routing rules. Authentication and grants remain server-side.
export const OFA_ADMIN_USERNAMES: readonly string[] = ['dvp0322','dvp038','dvp03068','tzt05','vrv01'];
export const OFA_MEMBER_USERNAMES: readonly string[] = ['dvp060','dvp552'];
export const VIEWER_USERNAME = 'aa3344';

export function loginSource(username:string):'tz'|'ofa'|'viewer'{
 const name=username.trim().toLowerCase();
 if(name===VIEWER_USERNAME)return 'viewer';
 return OFA_ADMIN_USERNAMES.includes(name)||OFA_MEMBER_USERNAMES.includes(name)?'ofa':'tz';
}
