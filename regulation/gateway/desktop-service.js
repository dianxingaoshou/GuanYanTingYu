// A private instance of the original DeepSeek gateway for the Qt app.
// Credentials travel over the child process pipe, never in arguments or logs.
import {readFileSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {createInterface} from 'node:readline';
import {createGateway} from './server.js';

const transport = createInterface({input:process.stdin,crlfDelay:Infinity});
transport.once('line',line=>{
  try {
    const {token,key,config} = JSON.parse(line);
    const env = config ? parseEnv(readFileSync(config,'utf8')) : process.env;
    const modelKey=(key || env.DEEPSEEK_API_KEY || env.MODEL_API_KEY || '').trim();
    const configuredModel=(env.MODEL_NAME || '').trim();
    // A generic MODEL_API_KEY might belong to an unrelated provider.
    if(!key && !env.DEEPSEEK_API_KEY && (
      (env.MODEL_BASE_URL && !/^https:\/\/api\.deepseek\.com(?:\/v1)?\/?$/i.test(env.MODEL_BASE_URL.trim())) ||
      (configuredModel && !/^deepseek-[a-zA-Z0-9._-]+$/.test(configuredModel)))) {
      process.stdout.write('{"error":"provider"}\n');
      process.exitCode=1;
      transport.close();
      return;
    }
    if (!modelKey || /\s/u.test(modelKey) || modelKey.length>4096) throw Error('Missing key');
    const model=!key && /^deepseek-[a-zA-Z0-9._-]+$/.test(configuredModel) ? configuredModel : 'deepseek-flash';
    // The direct connection never forwards an API key to a configurable host.
    const server=createGateway({MODEL_API_KEY:modelKey, MODEL_NAME:model,
      MODEL_BASE_URL:'https://api.deepseek.com', GATEWAY_TOKEN:token});
    server.listen(0,'127.0.0.1',()=>{
      process.stdout.write(JSON.stringify({port:server.address().port,model})+'\n');
    });
  } catch {
    process.stdout.write('{"error":"configuration"}\n');
    process.exitCode=1;
    transport.close();
  }
});
transport.on('close',()=>process.exit(process.exitCode||0));
