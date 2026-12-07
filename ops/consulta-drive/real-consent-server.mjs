import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {consentService} from './consent-server.mjs';
import {realProfile} from './real-profile.mjs';
export const realConsent=(options={})=>consentService({...options,profile:realProfile,loadConfig:options.loadConfig||(async()=>JSON.parse(await readFile('/secrets/prisma/aprov-config.json','utf8')))});
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)realConsent().listen(Number(process.env.PORT||8080));
