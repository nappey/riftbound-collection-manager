import DeckBuilder from './DeckBuilder';
import DeckCheck from './DeckCheck';

// Unified "Decks" tab: build & save decks, or check a pasted decklist
// against your collection. The navigation picks which (`mode`).
export default function Decks({
  allCards, collection, foilCollection, prices, pricesLoading,
  decks, setDecks, onOpenModal, newDeckLegend, onNewDeckConsumed, openDeck, onOpenDeckConsumed, onOpenEvents,
  sharedDeck, onSharedDeckConsumed, cardModalProps,
  // Signed-in website: friends' collections for the Missing list, and the Share toggle.
  friends, canShare = false, live,
  // false on the GitHub Pages build: no collection, so no Deck Check tab and
  // no ownership markers in the builder.
  ownership = true,
  mode = 'builder', onEditingChange,
}) {
  return (
    <div className="decks-wrap">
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
          live={live}
          newDeckLegend={newDeckLegend}
          onNewDeckConsumed={onNewDeckConsumed}
          openDeck={openDeck}
          onOpenDeckConsumed={onOpenDeckConsumed}
          onOpenEvents={onOpenEvents}
          sharedDeck={sharedDeck}
          onSharedDeckConsumed={onSharedDeckConsumed}
          ownership={ownership}
          cardModalProps={cardModalProps}
          onEditingChange={onEditingChange}
        />
      ) : (
        <>
          <header className="deckcheck-head"><h1>Deck Check</h1></header>
          <DeckCheck allCards={allCards} collection={collection} />
        </>
      )}
    </div>
  );
}
