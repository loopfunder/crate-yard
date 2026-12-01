// The player passes the validated book, whose minimum counts come from the registry.
export function rankRooms({ puzzles, fallback }) {
  if (fallback) return [];
  const sorted = [...puzzles].sort((a, b) =>
    b.min_pushes - a.min_pushes || a.id.localeCompare(b.id, 'en'));
  let rank = 0;
  return sorted.map((room, index) => {
    if (!index || room.min_pushes !== sorted[index - 1].min_pushes) rank = index + 1;
    return { rank, room };
  });
}

export function contributorHref(author) {
  if (!author || author === 'unknown' || !/^~?[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(author)) return null;
  return 'https://loopfunder.com/help-build/crate-yard/by/' + encodeURIComponent(author);
}

export function liveStandings(yard) {
  return rankRooms({ puzzles: yard.puzzles, fallback: yard.book.fallback })
    .map(({ rank, room }) => ({ rank, room, credit: yard.credit(room) }));
}

export function mountScoreboard(panel) {
  const body = panel.querySelector('tbody');
  let rendered = new Map();
  return (yard, replaying) => {
    const standings = replaying ? [] : liveStandings(yard);
    const active = document.activeElement;
    const hadFocus = panel.contains(active);
    const focusedRoom = hadFocus && active.closest('tr')?.dataset.rankedRoom;
    const focusedCredit = focusedRoom && active.closest('.byline');
    const next = new Map();

    standings.forEach((entry, index) => {
      const { rank, room, credit } = entry;
      const signature = JSON.stringify([room.title, room.min_pushes, credit]);
      const previous = rendered.get(room.id);
      let row = previous?.row;
      if (!row || previous.signature !== signature) {
        row = createRow(entry);
        previous?.row.replaceWith(row);
      }
      if (row.cells[0].textContent !== String(rank)) row.cells[0].textContent = rank;
      if (body.rows[index] !== row) body.insertBefore(row, body.rows[index] ?? null);
      next.set(room.id, { row, signature });
    });
    for (const [id, { row }] of rendered) if (!next.has(id)) row.remove();
    rendered = next;
    panel.hidden = !standings.length;

    if (hadFocus && panel.hidden) {
      document.getElementById('book-title').focus();
    } else if (focusedRoom && document.activeElement !== active) {
      const row = rendered.get(focusedRoom)?.row;
      const credit = focusedCredit && row?.querySelector('.byline a');
      if (row) (credit || row.querySelector('a')).focus({ preventScroll: true });
      else panel.querySelector('summary').focus();
    }
  };
}

function createRow({ rank, room, credit: author }) {
  const row = document.createElement('tr');
  row.dataset.rankedRoom = room.id;
  row.insertCell().textContent = rank;
  const detail = row.insertCell();
  const link = document.createElement('a');
  link.href = '#' + room.id;
  link.textContent = room.title;
  detail.append(link);

  const byline = document.createElement('div');
  byline.className = 'byline';
  const href = contributorHref(author);
  if (href) {
    const credit = document.createElement('a');
    credit.href = href;
    credit.textContent = author;
    byline.append('By ', credit);
  } else {
    byline.textContent = author && author !== 'unknown' ? 'By ' + author : 'Builder unlisted';
  }
  detail.append(byline);
  row.insertCell().textContent = room.min_pushes;
  return row;
}
