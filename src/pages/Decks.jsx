import { useState } from 'react';
import DeckBuilder from './DeckBuilder';
import DeckCheck from './DeckCheck';

// Unified "Decks" tab: build & save decks, or check a pasted decklist
// against your collection. Toggled by a segmented control up top.
export default function Decks({
  allCards, collection, foilCollection, prices, pricesLoading,
  decks, setDecks, onOpenModal, newDeckLegend, onNewDeckConsumed, openDeck, onOpenDeckConsumed,
  sharedDeck, onSharedDeckConsumed, cardModalProps,
  // Signed-in website: friends' collections for the Missing list, and the Share toggle.
  friends, canShare = false,
  // false on the GitHub Pages build: no collection, so no Deck Check tab and
  // no ownership markers in the builder.
  ownership = true,
}) {
  const [mode, setMode] = useState('builder'); // 'builder' | 'check'
  const [editing, setEditing] = useState(false); // a deck is open in the builder
  // A deck opened from elsewhere (Ctrl+K) shows the builder.
  const [seenReq, setSeenReq] = useState(null);
  if (openDeck && openDeck !== seenReq) { setSeenReq(openDeck); if (mode !== 'builder') setMode('builder'); }

  return (
    <div className="decks-wrap">
      {ownership && !(editing && mode === 'builder') && <div className="decks-modebar">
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
          friends={friends}
          canShare={canShare}
          newDeckLegend={newDeckLegend}
          onNewDeckConsumed={onNewDeckConsumed}
          openDeck={openDeck}
          onOpenDeckConsumed={onOpenDeckConsumed}
          sharedDeck={sharedDeck}
          onSharedDeckConsumed={onSharedDeckConsumed}
          ownership={ownership}
          cardModalProps={cardModalProps}
          onEditingChange={setEditing}
        />
      ) : (
        <DeckCheck allCards={allCards} collection={collection} />
      )}
    </div>
  );
}
