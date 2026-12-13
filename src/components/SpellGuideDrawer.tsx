import React from 'react';
import { X, Hand, Sparkles, Shield, Zap, Orbit } from 'lucide-react';

interface SpellGuideDrawerProps {
  open: boolean;
  onClose: () => void;
}

const GESTURES = [
  {
    name: 'Right-Hand Snap',
    effect: 'Shifts the background into the Doomsday Cathedral Throne Room and starts orchestral music.',
    icon: Sparkles,
  },
  {
    name: 'Open Palm',
    effect: 'Projects a rotating emerald eldritch shield mandala from your palm.',
    icon: Shield,
  },
  {
    name: 'Index Point',
    effect: 'Fires a crackling emerald plasma beam from your fingertip.',
    icon: Zap,
  },
  {
    name: 'Closed Fist',
    effect: 'Summons an imploding gravitational vortex around your hand.',
    icon: Orbit,
  },
  {
    name: 'Both Hands Raised',
    effect: 'Tears open a dual-hand dimensional rift with arcing lightning.',
    icon: Hand,
  },
];

export const SpellGuideDrawer: React.FC<SpellGuideDrawerProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-xs">
      <aside
        aria-label="Spell and Scene Guide"
        className="w-full max-w-md h-full bg-[#0a0f0c]/95 border-l border-white/10 p-6 overflow-y-auto flex flex-col gap-6"
      >
        <div className="flex items-center justify-between pb-4 border-b border-white/10">
          <h2 className="font-display text-lg font-semibold tracking-wide text-[#e6ece8]">
            Gestures and Scene Guide
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide"
            className="p-2 rounded-lg text-[#9aa8a0] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-col gap-4">
          <h3 className="text-sm font-semibold text-emerald-400">Hand Gestures</h3>
          <div className="flex flex-col divide-y divide-white/10">
            {GESTURES.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.name} className="py-3.5 flex items-start gap-3.5">
                  <div className="mt-0.5 p-2 rounded-lg bg-emerald-950/70 text-emerald-400 shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#e6ece8]">{item.name}</p>
                    <p className="text-xs leading-relaxed text-[#9aa8a0] mt-0.5">{item.effect}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-3 pt-2">
          <h3 className="text-sm font-semibold text-emerald-400">Throne Room Environment</h3>
          <div className="aspect-video rounded-lg overflow-hidden bg-[#101814] border border-white/10">
            <img
              src="/assets/aistudio/image_6f42dc0b.png"
              alt="Cathedral stained-glass throne room backdrop"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      </aside>
    </div>
  );
};
