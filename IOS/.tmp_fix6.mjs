import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/App.tsx';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

// import
const anchor = "import { WenkuFlightOverlay, wenkuFlightBridge } from '@ui/components/wenku/WenkuFlightBridge';";
if (!s.includes(anchor)) throw new Error('flight import missing');
s = s.replace(anchor, anchor + eol + "import { WenkuVolumeFlightOverlay } from '@ui/components/wenku/WenkuVolumeFlightOverlay';");

// 挂载：紧跟 WenkuFlightOverlay（Kotlin MainActivity.kt:2107 在 2104 之后）
const mountAnchor = [
  '            onFinished={() => wenkuFlightBridge.finished(frame.request)}',
  '          />',
  '        )}',
  '      />',
].join(eol);
if (!s.includes(mountAnchor)) throw new Error('flight overlay mount missing');
const mount = mountAnchor + eol +
  '      {/* `MainActivity.kt:2107` —— 整卷飞行覆盖层，紧跟在封面飞行之后。' + eol +
  '          与封面飞行是**两个独立的 object**（`WenkuVolumeFlightBridge` vs `WenkuFlightBridge`），' + eol +
  '          各有自己的 request / progress / suppressRouteMotion，合并会破坏「互不干扰」这条语义。' + eol +
  '          没有请求时它是一张空盒子（零绘制成本），但**不能卸载** —— 书架删掉覆盖层的那一刻飞行就会中断。 */}' + eol +
  '      <WenkuVolumeFlightOverlay />';
s = s.replace(mountAnchor, mount);
writeFileSync(f, s, 'utf8');
console.log('App mounted');
