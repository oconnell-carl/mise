import { useState } from 'react';
import {
  ChefHat,
  Fish,
  Flame,
  Salad,
  Soup,
  UtensilsCrossed,
} from 'lucide-react';
import type { Recipe } from '../../shared/types.js';
import { safeExternalUrl } from '../recipeDisplay.js';

interface RecipeThumbnailProps {
  recipe: Pick<Recipe, 'id' | 'title' | 'imageUrl' | 'dietaryTags'>;
  className?: string;
}

const FALLBACK_STYLES: Array<{ bg: string; fg: string; Icon: typeof Soup }> = [
  { bg: 'bg-copper-soft', fg: 'text-copper', Icon: Flame },
  { bg: 'bg-herb-soft', fg: 'text-herb', Icon: Salad },
  { bg: 'bg-saffron-soft', fg: 'text-saffron', Icon: Soup },
  { bg: 'bg-stone', fg: 'text-umber', Icon: ChefHat },
  { bg: 'bg-copper-soft', fg: 'text-ink', Icon: UtensilsCrossed },
];

function pickFallback(recipe: Pick<Recipe, 'id' | 'title' | 'dietaryTags'>) {
  const lower = recipe.title.toLowerCase();
  if (/salmon|cod|fish|prawn|tuna/.test(lower)) {
    return { bg: 'bg-stone', fg: 'text-ink', Icon: Fish };
  }
  if (/curry|dahl|soup|stew|chilli|ragu/.test(lower)) {
    return { bg: 'bg-copper-soft', fg: 'text-copper', Icon: Soup };
  }
  if (/salad|bowl|veg|green|herb/.test(lower)) {
    return { bg: 'bg-herb-soft', fg: 'text-herb', Icon: Salad };
  }
  if (/roast|sear|grill|fry|fajita|steak|chicken/.test(lower)) {
    return { bg: 'bg-saffron-soft', fg: 'text-saffron', Icon: Flame };
  }
  let hash = 0;
  for (let i = 0; i < recipe.id.length; i++) {
    hash = (hash * 31 + recipe.id.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_STYLES[hash % FALLBACK_STYLES.length]!;
}

export function RecipeThumbnail({
  recipe,
  className = 'h-[88px] w-[88px] rounded-xl',
}: RecipeThumbnailProps) {
  const [prevImageUrl, setPrevImageUrl] = useState(recipe.imageUrl);
  const [failed, setFailed] = useState(false);

  if (prevImageUrl !== recipe.imageUrl) {
    setPrevImageUrl(recipe.imageUrl);
    setFailed(false);
  }

  const safeSrc = safeExternalUrl(recipe.imageUrl);

  if (safeSrc && !failed) {
    return (
      <div className={`relative overflow-hidden border border-rule bg-stone ${className}`}>
        <img
          src={safeSrc}
          alt={recipe.title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  const { bg, fg, Icon } = pickFallback(recipe);
  return (
    <div
      role="img"
      aria-label={recipe.title}
      className={`flex items-center justify-center border border-rule ${bg} ${fg} ${className}`}
    >
      <Icon className="h-7 w-7 stroke-[1.5]" aria-hidden="true" />
    </div>
  );
}
