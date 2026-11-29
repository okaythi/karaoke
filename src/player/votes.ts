import { fetchVotes, sendVote, type VoteAction, type VoteState } from './api';
import { byId, type TheaterDeckDom } from './dom';
import type { Identity } from './identity';
import { detectMusicVisitor, type TheaterStore } from './store';

export interface Votes {
  /** Resets immediately and loads the totals + listener vote for `videoKey`. */
  show(videoKey: string): void;
  destroy(): void;
}

export function createVotes(
  identity: Identity,
  options?: { store?: TheaterStore; deck?: Pick<TheaterDeckDom, 'likeButton' | 'dislikeButton' | 'likeCount' | 'dislikeCount'> }
): Votes {
  const likeButton = options?.deck?.likeButton ?? byId<HTMLButtonElement>('deck-like-btn');
  const dislikeButton = options?.deck?.dislikeButton ?? byId<HTMLButtonElement>('deck-dislike-btn');
  const likeCount = options?.deck?.likeCount ?? byId('deck-like-count');
  const dislikeCount = options?.deck?.dislikeCount ?? byId('deck-dislike-count');

  let videoKey: string | null = null;
  let vote: VoteAction | null = null;
  let sending = false;

  const showVote = () => {
    likeButton.classList.toggle('active', vote === 'like');
    dislikeButton.classList.toggle('active', vote === 'dislike');
  };

  const apply = (state: VoteState) => {
    vote = state.liked ? 'like' : state.disliked ? 'dislike' : null;
    likeCount.textContent = String(state.totalLikes || 0);
    dislikeCount.textContent = String(state.totalDislikes || 0);
    showVote();
  };

  const refresh = async (key: string, krId: string | null) => {
    const state = await fetchVotes(key, krId);
    if (state && videoKey === key) apply(state);
  };

  const show = (key: string) => {
    if (videoKey !== key) {
      videoKey = key;
      apply({ liked: false, disliked: false, totalLikes: 0, totalDislikes: 0 });
    }
    const krId = identity.known();
    void refresh(key, krId);
    if (!krId) {
      void identity.eventually().then(id => {
        if (id && videoKey === key) void refresh(key, id);
      });
    }
  };

  const cast = async (action: VoteAction) => {
    const isMusicVisitor = options?.store ? options.store.getState().isMusicVisitor : detectMusicVisitor();
    if (isMusicVisitor || !videoKey || sending) return;
    const key = videoKey;
    const previous = vote;
    vote = vote === action ? null : action;
    showVote();
    sending = true;
    try {
      const state = await sendVote(key, action, await identity.now());
      if (videoKey !== key) return;
      if (state) apply(state);
      else {
        vote = previous;
        showVote();
      }
    } finally {
      sending = false;
    }
  };

  const onLike = () => void cast('like');
  const onDislike = () => void cast('dislike');
  likeButton.addEventListener('click', onLike);
  dislikeButton.addEventListener('click', onDislike);

  return {
    show,
    destroy() {
      likeButton.removeEventListener('click', onLike);
      dislikeButton.removeEventListener('click', onDislike);
    }
  };
}
