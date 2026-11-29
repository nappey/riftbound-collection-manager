import { useState } from 'react';
import DeckBuilder from './DeckBuilder';
import DeckCheck from './DeckCheck';

// Unified "Decks" tab: build & save decks, or check a pasted decklist
// against your collection. Toggled by a segmented control up top.
export default function Decks({
  allCards, collection, foilCollection, prices, pricesLoading,
  decks, setDecks, onOpenModal, newDeckLegend, onNewDeckConsumed,
  // false on the GitHub Pages build: no collection, so no Deck Check tab and
  // no ownership markers in the builder.
  ownership = true,
}) {
  const [mode, setMode] = useState('builder'); // 'builder' | 'check'

  return (
    <div className="decks-wrap">
      {ownership && <div className="decks-modebar">
        <div className="seg">
          <button className={mode === 'builder' ? 'active' : ''} onClick={() => setMode('builder')}>Builder</button>
          <button className={mode === 'check' ? 'active' : ''} onClick={() => setMode('check')}>Deck Check</button>
        </div>
      </div>}

      {mode === 'builder' || !ownership ? (
        <DeckBuilder
          allCards={allCards}
          collection={collection}
          foilCollection={foilCollection}
          prices={prices}
          pricesLoading={pricesLoading}
          decks={decks}
          setDecks={setDecks}
          onOpenModal={onOpenModal}
          newDeckLegend={newDeckLegend}
          onNewDeckConsumed={onNewDeckConsumed}
          ownership={ownership}
        />
      ) : (
        <DeckCheck allCards={allCards} collection={collection} />
      )}
    </div>
  );
}
