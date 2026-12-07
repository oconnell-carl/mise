import { useEffect, useState } from 'react';
import type { Recipe } from '../../shared/types.js';

interface RecipeThumbnailProps {
  recipe: Pick<Recipe, 'id' | 'title' | 'imageUrl' | 'dietaryTags'>;
  className?: string;
}

const FALLBACK_PALETTES: Array<{ bg: string; emoji: string }> = [
  { bg: 'from-[#E9F5BE] to-[#CFE888]', emoji: '🥗' },
  { bg: 'from-[#FDE6C4] to-[#F7C98A]', emoji: '🍝' },
  { bg: 'from-[#FADBD8] to-[#F2B5AE]', emoji: '🍲' },
  { bg: 'from-[#D7EFE3] to-[#A8DEC5]', emoji: '🥘' },
  { bg: 'from-[#F9E7B2] to-[#EED07C]', emoji: '🍛' },
  { bg: 'from-[#E3E8F8] to-[#C3D0F0]', emoji: '🐟' },
];

function pickFallback(recipe: Pick<Recipe, 'id' | 'title' | 'dietaryTags'>) {
  const lower = recipe.title.toLowerCase();
  if (/salmon|cod|fish/.test(lower)) return { bg: 'from-[#D7EFE3] to-[#A8DEC5]', emoji: '🐟' };
  if (/pasta|bolognese|spaghetti|noodle/.test(lower)) return { bg: 'from-[#FDE6C4] to-[#F7C98A]', emoji: '🍝' };
  if (/curry|dahl/.test(lower)) return { bg: 'from-[#F9E7B2] to-[#EED07C]', emoji: '🍛' };
  if (/fajita|burrito|taco|chilli/.test(lower)) return { bg: 'from-[#FADBD8] to-[#F2B5AE]', emoji: '🌮' };
  if (/rice|bowl/.test(lower)) return { bg: 'from-[#E9F5BE] to-[#CFE888]', emoji: '🍚' };
  if (/shakshuka|egg/.test(lower)) return { bg: 'from-[#FDE6C4] to-[#F5B78A]', emoji: '🍳' };
  let hash = 0;
  for (let i = 0; i < recipe.id.length; i++) {
    hash = (hash * 31 + recipe.id.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_PALETTES[hash % FALLBACK_PALETTES.length]!;
}

export function RecipeThumbnail({ recipe, className = 'h-[88px] w-[88px] rounded-xl' }: RecipeThumbnailProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [recipe.imageUrl]);

  if (recipe.imageUrl && !failed) {
    return (
      <div className={`relative overflow-hidden bg-[#ECEAE2] ${className}`}>
        <img
          src={recipe.imageUrl}
          alt={recipe.title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  const fallback = pickFallback(recipe);
  return (
    <div
      role="img"
      aria-label={recipe.title}
      className={`flex items-center justify-center bg-gradient-to-br ${fallback.bg} ${className}`}
    >
      <span className="text-3xl select-none" aria-hidden="true">
        {fallback.emoji}
      </span>
    </div>
  );
}
