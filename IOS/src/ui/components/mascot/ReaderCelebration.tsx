import { useState } from 'react';
import { MascotAssetMap, mascotAssetUrl } from '@core/mascot/mascotSpriteSheet';
import { useMotion } from '../feedback/Motion';

// Android ReaderScreen's bottom-right Easter egg, separate from the centred
// BookComplete popup. The GIF is the original one-shot (no looping extension).
export function ReaderCelebration() {
  const { reduceMotion } = useMotion();
  const [animationFailed, setAnimationFailed] = useState(false);
  const [stillFailed, setStillFailed] = useState(false);
  const animated = !reduceMotion && !animationFailed;
  const source = animated
    ? '/mascot/roxy_celebration.gif'
    : mascotAssetUrl(MascotAssetMap.celebrate);

  return (
    <div className="rd-easter-egg" data-static={reduceMotion} aria-hidden="true">
      {animated || !stillFailed ? (
        <img
          key={source}
          className="rd-easter-egg-mascot"
          src={source}
          width={160}
          height={160}
          alt=""
          onError={() => {
            if (animated) setAnimationFailed(true);
            else setStillFailed(true);
          }}
        />
      ) : null}
      <div className="rd-easter-egg-bubble">Ciallo～(∠・ω&lt; )⌒★</div>
    </div>
  );
}
