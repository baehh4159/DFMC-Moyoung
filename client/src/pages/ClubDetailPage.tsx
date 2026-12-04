import { samePerson, managerIds } from '../firebase/identity';
import { parseMoyoungDate, scheduleTimes } from '../../../functions/src/dateTime.js';
import { accountCache, cacheForAccount } from '../firebase/accountCache';
import { hasPendingMutations } from '../firebase/apiInterceptor';
import React, { useState, useEffect, useRef } from 'react';
import { User, ClubDetailData, ClubPostItem, ClubPollItem, ClubScheduleItem } from '../types';
import { 
  ArrowLeft, Edit3, Image as ImageIcon, X, Trash2,
  Send, CornerDownRight, Heart, Handshake,
  Pin, PinOff, MoreVertical, MessageCircle, Calendar, Vote,
  Clock, MapPin, DollarSign, Wallet, Plus, Check, Eye, BarChart3, Loader2, RefreshCw, Link2, Search
} from 'lucide-react';
import { ClubAnalyticsModal } from '../components/ClubAnalyticsModal';
import { ScheduleActions } from '../components/ScheduleActions';
import { linkify } from '../utils/linkify';
import { useDraft } from '../utils/draft';
import { sameWeekdayAfter, todayKst, addDays, nextWeekday, copyText, describeEventDate, friendlyDate } from '../utils/scheduleTools';

interface ClubDetailPageProps {
  clubId: number;
  user: User;
  initialTab?: 'talk' | 'polls' | 'posts' | 'schedules' | 'photos';
  onBackToLobby: () => void;
  onOpenMessages?: (clubId: number, member?: { id: number; name: string; cell?: string }) => void;
}

export const ClubDetailPage: React.FC<ClubDetailPageProps> = ({
  clubId,
  user,
  onBackToLobby,
  onOpenMessages,
}) => {
  const accountCache = cacheForAccount(user.username);
  const [data, setData] = useState<ClubDetailData | null>(() => {
    try {
      const cached = accountCache.getItem(`dfmc_club_cache_${clubId}`);
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState<boolean>(() => {
    try {
      const cached = accountCache.getItem(`dfmc_club_cache_${clubId}`);
      return !cached;
    } catch {
      return true;
    }
  });
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [showAnalyticsModal, setShowAnalyticsModal] = useState(false);

  // Edit Club Info Modal (Head Admin)
  const [showEditModal, setShowEditModal] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editIcon, setEditIcon] = useState('');

  // Create Poll Modal
  const [showPollModal, setShowPollModal] = useState(false);
  const [pollTitle, setPollTitle] = useState('');
  const [pollDesc, setPollDesc] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['참석', '불참']);
  const [pollEndDate, setPollEndDate] = useState('');
  const [selectedVoteOption, setSelectedVoteOption] = useState<Record<number, string>>({});
  const [isSubmittingVote, setIsSubmittingVote] = useState<number | null>(null);

  // Create Schedule Modal
  const [showSchedModal, setShowSchedModal] = useState(false);
  const [schedTitle, setSchedTitle] = useState('');
  const [schedDate, setSchedDate] = useState('');
  const [schedStartTime, setSchedStartTime] = useState('22:00');
  const [schedEndTime, setSchedEndTime] = useState('23:59');
  const [schedLocation, setSchedLocation] = useState('');
  const [schedFee, setSchedFee] = useState('10,000원');
  const [schedMax, setSchedMax] = useState('');
  // 수정 중인 일정 ID(없으면 새 일정). 카카오톡 채널 알림은 기본으로 보낸다.
  const [editingSchedId, setEditingSchedId] = useState<number | null>(null);
  const [schedNotify, setSchedNotify] = useState(true);
  // 새 일정만: 매주 같은 요일·시간으로 몇 번 만들지(첫 일정 포함).
  const [schedRepeat, setSchedRepeat] = useState(1);
  const [attendingScheduleId, setAttendingScheduleId] = useState<number | null>(null);
  // 총무: 일정 참석자 전원에게 1:1 메시지
  const [attendeeMsgSched, setAttendeeMsgSched] = useState<ClubScheduleItem | null>(null);
  const [attendeeMsgText, setAttendeeMsgText] = useState('');
  const [attendeeMsgSending, setAttendeeMsgSending] = useState(false);
  // 알림·공유 링크(?schedule=)로 들어오면 해당 일정 카드로 이동한다. 주소는 곧 정리되므로 처음 값을 기억한다.
  const focusScheduleRef = useRef<string | null>((() => {
    const fromUrl = new URLSearchParams(window.location.search).get('schedule');
    let fromHome: string | null = null;
    try { fromHome = sessionStorage.getItem('moyoung_focus_schedule'); sessionStorage.removeItem('moyoung_focus_schedule'); } catch {}
    return fromUrl || fromHome;
  })());
  const [highlightSchedId, setHighlightSchedId] = useState<number | null>(null);
  // 게시글 링크(?post=)도 같은 방식으로 찾아가 강조한다.
  const focusPostRef = useRef<string | null>(new URLSearchParams(window.location.search).get('post'));
  const [highlightPostId, setHighlightPostId] = useState<number | null>(null);
  // 참석 한마디 입력 중인 일정과 내용.
  const [noteEdit, setNoteEdit] = useState<{ schedId: number; text: string } | null>(null);
  const [noteSaving, setNoteSaving] = useState(false);
  // 피드 검색(불러온 글·일정·투표에서 찾는다).
  const [feedQuery, setFeedQuery] = useState('');
  // 지난번 이 모영을 본 시각. 그 뒤에 남이 올린 글·일정·투표에 '새 글'을 붙인다(처음 방문은 표시 없음).
  const seenAtRef = useRef<string | null>((() => {
    try { return JSON.parse(accountCache.getItem('dfmc_seen_cache') || '{}')[clubId] || null; } catch { return null; }
  })());

  // Feed Post Creation & Explorer File Upload
  // 쓰다 만 글은 모영별로 임시 저장한다.
  const [postContent, setPostContent] = useDraft(`post_${clubId}`);
  const [isSubmittingPost, setIsSubmittingPost] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Feed Post Editing & Explorer File Upload
  const [editingPostId, setEditingPostId] = useState<number | null>(null);
  const [editingContent, setEditingContent] = useState('');
  const [editingImageUrl, setEditingImageUrl] = useState('');
  const [isUpdatingPost, setIsUpdatingPost] = useState(false);

  // UI state
  // Removed artificial pinned banner state - actual pinned posts are rendered at top
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Comments & Replies
  const [openComments, setOpenComments] = useState<Record<number, boolean>>({});
  const [commentInputs, setCommentInputs] = useState<Record<number, string>>({});
  const [openScheduleComments, setOpenScheduleComments] = useState<Record<number, boolean>>({});
  const [scheduleCommentInputs, setScheduleCommentInputs] = useState<Record<number, string>>({});
  const [openPollComments, setOpenPollComments] = useState<Record<number, boolean>>({});
  const [pollCommentInputs, setPollCommentInputs] = useState<Record<number, string>>({});
  const [replyInputs, setReplyInputs] = useState<Record<number, string>>({});
  const [replyingToId, setReplyingToId] = useState<number | null>(null);

  // Kebab Menu State
  const [activeMenuId, setActiveMenuId] = useState<number | null>(null);

  // Handover Modal
  const [showHandoverModal, setShowHandoverModal] = useState(false);
  const [handoverActionType, setHandoverActionType] = useState<'appoint' | 'dismiss' | 'delegate'>('appoint');
  const [handoverTargetUserId, setHandoverTargetUserId] = useState<number | null>(null);
  const [handoverSearch, setHandoverSearch] = useState('');

  // Photo Lightbox
  const [lightboxPhoto, setLightboxPhoto] = useState<string | null>(null);

  // Feed Stream 10-item Pagination / Infinite Scroll
  const [visibleFeedCount, setVisibleFeedCount] = useState<number>(10);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const loadMoreRef = useRef<HTMLDivElement>(null);

  // 화면을 열어 둔 채 종료 시각이 지나도 일정·투표가 마감으로 내려가도록 1분마다 다시 판정한다.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  // 앱으로 돌아올 때와 보고 있는 동안 30초마다 조용히 새로 받아 다른 사람의 변경을 반영한다.
  // 진행 중인 변경이 있으면 건너뛰어 누르는 즉시 반영한 화면을 덮어쓰지 않는다.
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      if (document.visibilityState !== 'visible' || hasPendingMutations()) return;
      try {
        const res = await fetch(`/api/clubs/${clubId}`, { headers: { Authorization: `Bearer ${accountCache.getItem('dfmc_token')}` } });
        if (!res.ok || !active || hasPendingMutations()) return;
        const fresh: ClubDetailData = await res.json();
        if (active && !hasPendingMutations()) setData(prev => prev ? { ...fresh, churchMembers: prev.churchMembers ?? fresh.churchMembers } : prev);
      } catch {}
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 30 * 1000);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.clearInterval(timer);
    };
  }, [clubId]);

  const token = accountCache.getItem('dfmc_token');

  // Close kebab menu when clicking outside
  useEffect(() => {
    const handleClickOutside = () => setActiveMenuId(null);
    window.addEventListener('click', handleClickOutside);
    return () => window.removeEventListener('click', handleClickOutside);
  }, []);

  const flash = (msg: string) => {
    setActionMessage(msg);
    setActionError('');
    setTimeout(() => setActionMessage(''), 4000);
  };

  const flashErr = (err: string) => {
    setActionError(err);
    setTimeout(() => setActionError(''), 4000);
  };

  useEffect(() => {
    if(!showHandoverModal) return;
    let active=true;
    fetch('/api/clubs/'+clubId+'/members',{headers:{Authorization:'Bearer '+token}})
      .then(async response=>{const result=await response.json();if(!response.ok)throw new Error(result.error);return result;})
      .then(result=>{if(active)setData(prev=>prev?{...prev,churchMembers:result.members}:prev);})
      .catch(error=>{if(active)flashErr(error.message);});
    return ()=>{active=false;};
  },[showHandoverModal,clubId,token]);

  useEffect(() => {
    if (!data || isSubmittingVote !== null || attendingScheduleId !== null) return;
    try { cacheForAccount(user.username).setItem(`dfmc_club_cache_${clubId}`, JSON.stringify(data)); } catch {}
  }, [data, clubId, user.username, isSubmittingVote, attendingScheduleId]);

  const loadClubData = async () => {
    const cacheKey = `dfmc_club_cache_${clubId}`;
    const cached = accountCache.getItem(cacheKey);
    if (cached && !data) {
      try {
        const d = JSON.parse(cached);
        setData(d);
        setEditName(d.club.name);
        setEditDesc(d.club.description);
        setEditIcon(d.club.icon);
      } catch(e) {}
    }

    try {
      const res = await fetch(`/api/clubs/${clubId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('모영 정보를 불러오지 못했습니다.');
      const d: ClubDetailData = await res.json();
      accountCache.setItem(cacheKey, JSON.stringify(d));
      setData(d);
      setEditName(d.club.name);
      setEditDesc(d.club.description);
      setEditIcon(d.club.icon);
    } catch (err: any) {
      flashErr(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Track feed view count once per browser session (regardless of entry route: polls, schedules, or club cards)
  const trackFeedVisit = async () => {
    const sessionKey = `dfmc_visited_club_${clubId}`;
    if (!sessionStorage.getItem(sessionKey)) {
      try {
        sessionStorage.setItem(sessionKey, '1');
        const res = await fetch(`/api/clubs/${clubId}/visit`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const vData = await res.json();
          if (vData.view_count !== undefined) {
            setData(prev => prev ? {
              ...prev,
              club: {
                ...prev.club,
                view_count: vData.view_count
              }
            } : prev);
          }
        }
      } catch (err) {
        console.warn('방문 조회수 집계 안내:', err);
      }
    }
  };

  useEffect(() => {
    loadClubData();
    trackFeedVisit();
  }, [clubId]);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    chatEndRef.current?.scrollIntoView({ behavior });
  };

  // 1. Update Club Name / Icon (Head Admin only)
  const handleSaveClubInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch(`/api/clubs/${clubId}/info`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: editName, description: editDesc, icon: editIcon }),
      });
      const resData = await res.json();
      if (!res.ok) throw new Error(resData.error);
      flash(resData.message);
      setShowEditModal(false);
      loadClubData();
    } catch (err: any) {
      flashErr(err.message);
    }
  };

  // 2. Toggle Pin Post
  const handleTogglePinPost = async (postId: number) => {
    // Optimistic toggle
    setData(prev => {
      if (!prev) return prev;
      return { ...prev, posts: prev.posts.map(p => p.id === postId ? { ...p, is_pinned: p.is_pinned ? 0 : 1 } : p) };
    });
    try {
      const res = await fetch(`/api/clubs/${clubId}/posts/${postId}/pin`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
      });
      const resData = await res.json();
      if (!res.ok) throw new Error(resData.error);
      flash(resData.message);
    } catch (err: any) {
      flashErr(err.message);
      loadClubData();
    }
  };

  // 3. File Explorer Select & Remove for Create Post


  // 4. File Explorer Select & Remove for Edit Post
  const handleStartEditPost = (post: ClubPostItem) => {
    setEditingPostId(post.id);
    setEditingContent(post.content || '');
    setEditingImageUrl(post.image_url || '');

  };


  const handleRemoveEditImage = () => {


    setEditingImageUrl('');

  };

  // 5. Create Post (Text is optional if image exists! "중요 공지" checkbox removed)
  const handleCreatePost = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const hasText = Boolean(postContent.trim());
    const hasImage = false;
    if (!hasText && !hasImage) {
      flashErr('글 내용을 입력해 주세요.');
      return;
    }

    setIsSubmittingPost(true);
    try {
      const finalImageUrl = null;


      const res = await fetch(`/api/clubs/${clubId}/posts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ content: postContent.trim(), image_url: finalImageUrl }),
      });
      const resData = await res.json();
      if (!res.ok) throw new Error(resData.error);
      flash(resData.message);
      setPostContent('');

      await loadClubData();
      setTimeout(() => scrollToBottom('smooth'), 100);
    } catch (err: any) {
      flashErr(err.message);
    } finally {
      setIsSubmittingPost(false);
    }
  };

  // 6. Update Post (Text is optional if image exists!)
  const handleUpdatePost = async (postId: number) => {
    const hasText = Boolean(editingContent.trim());
    const hasImage = Boolean(editingImageUrl.trim());
    if (!hasText && !hasImage) {
      flashErr('글 내용을 입력해 주세요.');
      return;
    }

    setIsUpdatingPost(true);
    try {
      let finalImageUrl = editingImageUrl.trim() || null;


      const res = await fetch(`/api/clubs/${clubId}/posts/${postId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          content: editingContent.trim(),
          image_url: finalImageUrl,
        }),
      });
      const resData = await res.json();
      if (!res.ok) throw new Error(resData.error);
      flash(resData.message);
      setEditingPostId(null);
      setEditingContent('');
      setEditingImageUrl('');

      await loadClubData();
    } catch (err: any) {
      flashErr(err.message);
    } finally {
      setIsUpdatingPost(false);
    }
  };

  // 7. Delete Post (Media Admin & Head/Server Admin ONLY)
  const handleDeletePost = async (postId: number) => {
    if (!confirm('이 글을 삭제하시겠습니까?')) return;
    // Optimistic remove
    setData(prev => {
      if (!prev) return prev;
      return { ...prev, posts: prev.posts.filter(p => p.id !== postId) };
    });
    flash('게시글이 삭제되었습니다.');
    try {
      fetch(`/api/clubs/${clubId}/posts/${postId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch (err: any) {
      flashErr(err.message);
      loadClubData();
    }
  };

  // 8. Reactions Handler (Target: 'post', 'comment', or 'schedule', emoji includes 'smile')
  const handleToggleReaction = async (targetType: 'post' | 'comment' | 'schedule', targetId: number, emoji: string) => {
    // Optimistic UI Update
    if (data) {
      const newData = { ...data };
      const toggleEmoji = (item: any) => {
        if (!item.reactions) item.reactions = {};
        if (!item.my_reactions) item.my_reactions = [];
        
        const hasReacted = item.my_reactions.includes(emoji);
        if (hasReacted) {
          item.my_reactions = item.my_reactions.filter((e: string) => e !== emoji);
          item.reactions[emoji] = Math.max(0, (item.reactions[emoji] || 0) - 1);
        } else {
          item.my_reactions.push(emoji);
          item.reactions[emoji] = (item.reactions[emoji] || 0) + 1;
        }
      };

      if (targetType === 'post') {
        const post = newData.posts?.find(p => p.id === targetId);
        if (post) toggleEmoji(post);
      } else if (targetType === 'comment') {
        let found = false;
        newData.posts?.forEach(p => {
          if (found) return;
          const comm = p.comments?.find(c => c.id === targetId);
          if (comm) { toggleEmoji(comm); found = true; }
        });
        if (!found) {
          newData.schedules?.forEach(s => {
            if (found) return;
            const comm = s.comments?.find(c => c.id === targetId);
            if (comm) { toggleEmoji(comm); found = true; }
          });
        }
      } else if (targetType === 'schedule') {
        const sched = newData.schedules?.find(s => s.id === targetId);
        if (sched) toggleEmoji(sched);
      }
      setData(newData);
    }

    try {
      // Fire and forget
      fetch(`/api/clubs/${clubId}/reactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ targetType, targetId, emoji }),
      });
    } catch (err: any) {
      // Ignore background errors
    }
  };

  // 9. Comment Handlers
  const handleAddComment = async (postId: number, parentCommentId: number | null = null) => {
    const text = parentCommentId ? (replyInputs[parentCommentId] || '') : (commentInputs[postId] || '');
    if (!text.trim()) return;

    const tempId = Date.now();
    // Optimistic Update
    if (data) {
      const newData = { ...data };
      const newComment = {
        id: tempId,
        post_id: postId,
        user_id: user.id,
        user_name: user.name,
        user_cell: user.cell_name || '',
        content: text.trim(),
        parent_comment_id: parentCommentId,
        created_at: new Date().toISOString(),
        reactions: {},
        my_reactions: []
      };
      const post = newData.posts?.find(p => p.id === postId);
      if (post) {
        if (!post.comments) post.comments = [];
        post.comments.push(newComment);
      }
      setData(newData);
    }

    if (parentCommentId) {
      setReplyInputs(prev => ({ ...prev, [parentCommentId]: '' }));
      setReplyingToId(null);
    } else {
      setCommentInputs(prev => ({ ...prev, [postId]: '' }));
    }
    setOpenComments(prev => ({ ...prev, [postId]: true }));

    try {
      fetch(`/api/clubs/${clubId}/posts/${postId}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ content: text.trim(), parent_comment_id: parentCommentId }),
      }).then(res => res.json()).then(resData => {
        if (resData.comment) {
          setData(prev => {
            if (!prev) return prev;
            const newData = { ...prev };
            const post = newData.posts?.find(p => p.id === postId);
            if (post && post.comments) {
              const idx = post.comments.findIndex(c => c.id === tempId);
              if (idx !== -1) post.comments[idx] = resData.comment;
            }
            return newData;
          });
        }
      });
    } catch (err: any) {
      // Ignore background errors
    }
  };

  const handleAddScheduleComment = async (scheduleId: number, parentCommentId: number | null = null) => {
    const text = parentCommentId ? (replyInputs[parentCommentId] || '') : (scheduleCommentInputs[scheduleId] || '');
    if (!text.trim()) return;

    const tempId = Date.now();
    // Optimistic Update
    if (data) {
      const newData = { ...data };
      const newComment = {
        id: tempId,
        schedule_id: scheduleId,
        user_id: user.id,
        user_name: user.name,
        user_cell: user.cell_name || '',
        content: text.trim(),
        parent_comment_id: parentCommentId,
        created_at: new Date().toISOString(),
        reactions: {},
        my_reactions: []
      };
      const sched = newData.schedules?.find(s => s.id === scheduleId);
      if (sched) {
        if (!sched.comments) sched.comments = [];
        sched.comments.push(newComment);
      }
      setData(newData);
    }

    if (parentCommentId) {
      setReplyInputs(prev => ({ ...prev, [parentCommentId]: '' }));
      setReplyingToId(null);
    } else {
      setScheduleCommentInputs(prev => ({ ...prev, [scheduleId]: '' }));
    }
    setOpenScheduleComments(prev => ({ ...prev, [scheduleId]: true }));

    try {
      fetch(`/api/clubs/${clubId}/schedules/${scheduleId}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ content: text.trim(), parent_comment_id: parentCommentId }),
      }).then(res => res.json()).then(resData => {
        if (resData.comment) {
          setData(prev => {
            if (!prev) return prev;
            const newData = { ...prev };
            const sched = newData.schedules?.find(s => s.id === scheduleId);
            if (sched && sched.comments) {
              const idx = sched.comments.findIndex(c => c.id === tempId);
              if (idx !== -1) sched.comments[idx] = resData.comment;
            }
            return newData;
          });
        }
      });
    } catch (err: any) {
      // Ignore background errors
    }
  };

  const handleAddPollComment = async (pollId: number, parentCommentId: number | null = null) => {
    const text = parentCommentId ? (replyInputs[parentCommentId] || '') : (pollCommentInputs[pollId] || '');
    if (!text.trim()) return;

    const tempId = Date.now();
    // Optimistic Update
    if (data) {
      const newData = { ...data };
      const newComment = {
        id: tempId,
        poll_id: pollId,
        user_id: user.id,
        user_name: user.name,
        user_cell: user.cell_name || '',
        content: text.trim(),
        parent_comment_id: parentCommentId,
        created_at: new Date().toISOString()
      };
      const poll = newData.polls?.find(p => p.id === pollId);
      if (poll) {
        if (!poll.comments) poll.comments = [];
        poll.comments.push(newComment);
      }
      setData(newData);
    }

    if (parentCommentId) {
      setReplyInputs(prev => ({ ...prev, [parentCommentId]: '' }));
      setReplyingToId(null);
    } else {
      setPollCommentInputs(prev => ({ ...prev, [pollId]: '' }));
    }
    setOpenPollComments(prev => ({ ...prev, [pollId]: true }));

    try {
      fetch(`/api/clubs/${clubId}/polls/${pollId}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ content: text.trim(), parent_comment_id: parentCommentId }),
      }).then(res => res.json()).then(resData => {
        if (resData.comment) {
          setData(prev => {
            if (!prev) return prev;
            const newData = { ...prev };
            const poll = newData.polls?.find(p => p.id === pollId);
            if (poll && poll.comments) {
              const idx = poll.comments.findIndex(c => c.id === tempId);
              if (idx !== -1) poll.comments[idx] = resData.comment;
            }
            return newData;
          });
        }
      });
    } catch (err: any) {
      // Ignore background errors
    }
  };

  const handleDeleteComment = async (commentId: number) => {
    if (!confirm('댓글을 삭제하시겠습니까?')) return;
    // Optimistic remove from posts, schedules, and polls
    setData(prev => {
      if (!prev) return prev;
      const newData = { ...prev };
      newData.posts = newData.posts.map(p => ({
        ...p,
        comments: (p.comments || []).filter(c => c.id !== commentId)
      }));
      if (newData.schedules) {
        newData.schedules = newData.schedules.map(s => ({
          ...s,
          comments: (s.comments || []).filter(c => c.id !== commentId)
        }));
      }
      if (newData.polls) {
        newData.polls = newData.polls.map(p => ({
          ...p,
          comments: (p.comments || []).filter(c => c.id !== commentId)
        }));
      }
      return newData;
    });
    flash('댓글이 삭제되었습니다.');
    try {
      const res = await fetch(`/api/clubs/${clubId}/comments/${commentId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || '댓글을 삭제하지 못했습니다.');
    } catch (err: any) {
      flashErr(err.message);
      loadClubData();
    }
  };

  // 10. Handover Handlers
  const handleProposeHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!handoverTargetUserId) {
      flashErr('대상 성도를 선택해 주세요.');
      return;
    }
    const delegating = handoverActionType === 'delegate';
    if (delegating) {
      const target = (data?.churchMembers || []).find(m => m.id === handoverTargetUserId);
      if (!confirm(`내 총무 권한을 ${target?.name ?? '선택한 성도'}님에게 위임하시겠습니까?`)) return;
    }
    try {
      const res = await fetch(`/api/clubs/${clubId}/handover/${delegating ? 'delegate' : 'propose'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(delegating ? { targetUserId: handoverTargetUserId } : { targetUserId: handoverTargetUserId, actionType: handoverActionType }),
      });
      const resData = await res.json();
      if (!res.ok) throw new Error(resData.error);
      flash(resData.message);
      setShowHandoverModal(false);
      setHandoverTargetUserId(null);
      loadClubData();
    } catch (err: any) {
      flashErr(err.message);
    }
  };

  const handleAgreeHandover = async (voteId: number) => {
    try {
      const res = await fetch(`/api/clubs/${clubId}/handover/${voteId}/agree`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const resData = await res.json();
      if (!res.ok) throw new Error(resData.error);
      flash(resData.message);
      loadClubData();
    } catch (err: any) {
      flashErr(err.message);
    }
  };

  // 11. Create Poll Handler (Popup Modal)
  const handleCreatePoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pollTitle.trim()) {
      flashErr('투표 제목을 입력해 주세요.');
      return;
    }
    const cleanOptions = pollOptions.map(o => o.trim()).filter(Boolean);
    if (cleanOptions.length < 2) {
      flashErr('선택지를 2개 이상 입력해 주세요.');
      return;
    }
    if (!pollEndDate) {
      flashErr('투표 마감 일시를 설정해 주세요.');
      return;
    }
    try {
      const res = await fetch(`/api/clubs/${clubId}/polls`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          title: pollTitle.trim(),
          description: pollDesc.trim(),
          options: cleanOptions,
          end_date: pollEndDate
        }),
      });
      const resData = await res.json();
      if (!res.ok) throw new Error(resData.error);
      flash(resData.message);
      setShowPollModal(false);
      setPollTitle('');
      setPollDesc('');
      setPollOptions(['참석', '불참']);
      setPollEndDate('');
      // Optimistic add poll
      if (resData.poll) {
        setData(prev => {
          if (!prev) return prev;
          return { ...prev, polls: [resData.poll, ...prev.polls] };
        });
      } else {
        loadClubData();
      }
    } catch (err: any) {
      flashErr(err.message);
    }
  };

  // 12. Vote in Poll Handler (With Confirmation Button)
  const handleVoteSubmit = async (pollId: number) => {
    const option = selectedVoteOption[pollId];
    if (!option) {
      flashErr('투표할 항목을 먼저 선택해 주세요.');
      return;
    }
    if (isSubmittingVote !== null) return;
    const before = data?.polls.find(p=>p.id===pollId);
    if(!before) return;
    setIsSubmittingVote(pollId);
      // Optimistic vote update
      setData(prev => {
        if (!prev) return prev;
        return { ...prev, polls: prev.polls.map(p => {
          if (p.id !== pollId) return p;
          const newCounts = { ...p.option_counts };
          if (p.my_vote && newCounts[p.my_vote] !== undefined) newCounts[p.my_vote] = Math.max(0, newCounts[p.my_vote] - 1);
          newCounts[option] = (newCounts[option] || 0) + 1;
          return { ...p, my_vote: option, option_counts: newCounts, total_votes: (p.total_votes || 0) + (p.my_vote ? 0 : 1) };
        })};
      });

    try {
      const res = await fetch(`/api/clubs/${clubId}/polls/${pollId}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ selected_option: option, selectedOption: option }),
      });
      const resData = await res.json();
      if (!res.ok) throw new Error(resData.error);
      flash(resData.message);
    } catch (err: any) {
      setData(prev=>prev?{...prev,polls:prev.polls.map(p=>p.id===pollId?before:p)}:prev);
      flashErr(err.message);
    } finally {
      setIsSubmittingVote(null);
    }
  };

  // Close Poll Handler
  const handleClosePoll = async (pollId: number) => {
    if (!confirm('투표를 마감하시겠습니까? 마감하면 상단 고정이 풀리고 결과는 피드에 남습니다.')) return;
    // Optimistic close
    setData(prev => {
      if (!prev) return prev;
      return { ...prev, polls: prev.polls.map(p => p.id === pollId ? { ...p, is_closed: 1 } : p) };
    });
    flash('투표가 마감되었습니다.');
    try {
      fetch(`/api/clubs/${clubId}/polls/${pollId}/close`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch (err: any) {
      flashErr(err.message);
      loadClubData();
    }
  };

  // Delete Poll Handler
  const handleDeletePoll = async (pollId: number) => {
    if (!confirm('이 투표를 삭제하시겠습니까?')) return;
    // Optimistic remove
    setData(prev => {
      if (!prev) return prev;
      return { ...prev, polls: prev.polls.filter(p => p.id !== pollId) };
    });
    flash('투표가 삭제되었습니다.');
    try {
      fetch(`/api/clubs/${clubId}/polls/${pollId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch (err: any) {
      flashErr(err.message);
      loadClubData();
    }
  };

  const closeScheduleModal = () => {
    setShowSchedModal(false);
    setEditingSchedId(null);
    setSchedNotify(true);
    setSchedTitle('');
    setSchedDate('');
    setSchedStartTime('22:00');
    setSchedEndTime('23:59');
    setSchedLocation('');
    setSchedFee('10,000원');
    setSchedMax('');
    setSchedRepeat(1);
  };

  // 기존 일정 문구(YYYY-MM-DD HH:MM ~ HH:MM)를 폼에 채워 수정 창을 연다.
  const openEditSchedule = (sched: ClubScheduleItem) => {
    const match = String(sched.event_date || '').match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}))?(?:\s*~\s*(\d{1,2}:\d{2}))?/);
    const pad = (t?: string) => t ? t.padStart(5, '0') : '';
    setEditingSchedId(sched.id);
    setSchedNotify(true);
    setSchedTitle(sched.title || '');
    setSchedDate(match?.[1] || '');
    setSchedStartTime(pad(match?.[2]) || '19:00');
    setSchedEndTime(pad(match?.[3]) || '21:00');
    setSchedLocation(sched.location || '');
    setSchedFee(sched.fee_info || '');
    setSchedMax(sched.max_attendees ? String(sched.max_attendees) : '');
    setShowSchedModal(true);
  };

  // 같은 내용으로 새 일정 창을 연다. 날짜는 다음 주 같은 요일(지난 일정이면 오늘 이후의 같은 요일).
  const openCopySchedule = (sched: ClubScheduleItem) => {
    openEditSchedule(sched);
    const match = String(sched.event_date || '').match(/^(\d{4}-\d{2}-\d{2})/);
    setEditingSchedId(null);
    setSchedDate(match ? sameWeekdayAfter(match[1]) : '');
  };

  const sendAttendeeMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attendeeMsgSched || !attendeeMsgText.trim() || attendeeMsgSending) return;
    setAttendeeMsgSending(true);
    try {
      const res = await fetch(`/api/clubs/${clubId}/schedules/${attendeeMsgSched.id}/message`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ content: attendeeMsgText.trim() }),
      });
      const resData = await res.json();
      if (!res.ok) throw new Error(resData.error);
      flash(resData.message);
      setAttendeeMsgSched(null);
      setAttendeeMsgText('');
    } catch (err: any) {
      flashErr(err.message || '메시지를 보내지 못했습니다.');
    } finally {
      setAttendeeMsgSending(false);
    }
  };

  // 13. Create Schedule Handler (Popup Modal)
  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedTitle.trim() || !schedDate || !schedStartTime || !schedEndTime || !schedLocation.trim()) {
      flashErr('모임명, 날짜, 시간, 장소를 모두 입력해 주세요.');
      return;
    }
    try {
      const combinedDate = `${schedDate} ${schedStartTime} ~ ${schedEndTime}`;
      const editingId = editingSchedId;
      const res = await fetch(editingId ? `/api/clubs/${clubId}/schedules/${editingId}` : `/api/clubs/${clubId}/schedules`, {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          title: schedTitle.trim(),
          event_date: combinedDate,
          location: schedLocation.trim(),
          fee_info: schedFee.trim() || '10,000원',
          max_attendees: schedMax.trim() ? Number(schedMax) : null,
          notify_kakao: schedNotify,
          ...(!editingId && schedRepeat > 1 ? { repeat_weeks: schedRepeat } : {})
        }),
      });
      const resData = await res.json();
      if (!res.ok) throw new Error(resData.error);
      flash(resData.message);
      closeScheduleModal();
      if (editingId && resData.schedule) {
        // 수정은 참석자·댓글·반응을 그대로 두고 바뀐 항목만 반영한다.
        const changed = resData.schedule;
        setData(prev => prev ? { ...prev, schedules: prev.schedules.map(s => s.id !== editingId ? s : {
          ...s, title: changed.title, event_date: changed.event_date, location: changed.location, fee_info: changed.fee_info,
          max_attendees: changed.max_attendees ?? undefined, ...(Array.isArray(changed.attendees) ? { attendees: changed.attendees } : {}),
        }) } : prev);
        return;
      }
      // Optimistic add schedule (매주 반복이면 만든 일정 모두)
      if (resData.schedule) {
        const added = Array.isArray(resData.schedules) && resData.schedules.length ? resData.schedules : [resData.schedule];
        setData(prev => {
          if (!prev) return prev;
          return { ...prev, schedules: [...prev.schedules, ...added] };
        });
      } else {
        loadClubData();
      }
    } catch (err: any) {
      flashErr(err.message);
    }
  };

  // 14. Toggle Schedule Attendance Handler
  const handleToggleAttendance = async (scheduleId: number) => {
    if (attendingScheduleId !== null) return;
    const before = data?.schedules.find(s => s.id === scheduleId);
    if (!before) return;
    const attending = !(before.attendees || []).some((a: any) => samePerson(a, user));
    setAttendingScheduleId(scheduleId);
    const next = (before.attendees || []).filter((a: any) => !samePerson(a, user));
    if (attending) next.push({userId:user.id, userName:user.name, cellName:user.cell_name});
    setData(prev => prev ? {...prev, schedules:prev.schedules.map(s => s.id === scheduleId ? {...s, attendees:next, is_attending:attending} : s)} : prev);
    try {
      const res = await fetch('/api/clubs/' + clubId + '/schedules/' + scheduleId + '/attend', {method:'POST', headers:{Authorization:'Bearer ' + token,'Content-Type':'application/json'}, body:JSON.stringify({attending})});
      const result = await res.json(); if(!res.ok) throw new Error(result.error);
      // 취소로 대기자가 참석으로 바뀌었으면 대기 명단에서 뺀다.
      setData(prev => prev ? {...prev,schedules:prev.schedules.map(s=>s.id===scheduleId?{...s,attendees:result.attendees,is_attending:result.is_attending,
        ...(s.waitlist ? {waitlist:s.waitlist.filter(w=>!(result.attendees||[]).some((a:any)=>String(a.user_id ?? a.userId)===String(w.user_id)))} : {})}:s)} : prev);
    } catch(error:any) { setData(prev=>prev?{...prev,schedules:prev.schedules.map(s=>s.id===scheduleId?before:s)}:prev);flashErr(error.message); }
    finally { setAttendingScheduleId(null); }
  };

  // 참석 한마디 저장: 화면에 먼저 반영하고 서버 응답으로 맞춘다.
  const saveAttendNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteEdit || noteSaving) return;
    const { schedId, text } = noteEdit;
    const before = data?.schedules.find(s => s.id === schedId);
    if (!before) return;
    const note = text.replace(/\s+/g, ' ').trim();
    setNoteSaving(true);
    setData(prev => prev ? { ...prev, schedules: prev.schedules.map(s => s.id !== schedId ? s : {
      ...s, attendees: (s.attendees || []).map((a: any) => samePerson(a, user) ? { ...a, note } : a) }) } : prev);
    try {
      const res = await fetch(`/api/clubs/${clubId}/schedules/${schedId}/note`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ note }) });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);
      if (Array.isArray(result.attendees)) setData(prev => prev ? { ...prev, schedules: prev.schedules.map(s => s.id === schedId ? { ...s, attendees: result.attendees } : s) } : prev);
      setNoteEdit(null);
      flash(result.message);
    } catch (error: any) {
      setData(prev => prev ? { ...prev, schedules: prev.schedules.map(s => s.id === schedId ? before : s) } : prev);
      flashErr(error.message || '한마디를 저장하지 못했습니다.');
    } finally { setNoteSaving(false); }
  };

  // 정원이 찬 일정의 대기 신청·취소. 자리가 나면 서버가 순서대로 참석으로 바꾸고 카카오톡으로 알린다.
  const handleToggleWaiting = async (scheduleId: number) => {
    if (attendingScheduleId !== null) return;
    const before = data?.schedules.find(s => s.id === scheduleId);
    if (!before) return;
    const waiting = !before.my_waitlist_position;
    const list = (before.waitlist || []).filter(w => !samePerson(w, user));
    const optimistic = waiting ? [...list, { user_id: user.id, user_name: user.name, user_cell: user.cell_name }] : list;
    setAttendingScheduleId(scheduleId);
    setData(prev => prev ? {...prev, schedules: prev.schedules.map(s => s.id === scheduleId ? {...s, waitlist: optimistic, my_waitlist_position: waiting ? optimistic.length : 0} : s)} : prev);
    try {
      const res = await fetch(`/api/clubs/${clubId}/schedules/${scheduleId}/waitlist`, {method:'POST', headers:{Authorization:'Bearer ' + token,'Content-Type':'application/json'}, body:JSON.stringify({waiting})});
      const result = await res.json(); if (!res.ok) throw new Error(result.error);
      const waitlist = (result.waitlist || []).map((w: any) => ({ user_id: w.user_id ?? w.userId, user_name: w.user_name ?? w.userName, user_cell: w.user_cell ?? w.cellName ?? '' }));
      const position = waitlist.findIndex((w: any) => samePerson(w, user)) + 1;
      setData(prev => prev ? {...prev, schedules: prev.schedules.map(s => s.id === scheduleId ? {...s, waitlist, my_waitlist_position: position,
        attendees: result.attendees ?? s.attendees, is_attending: Boolean(result.is_attending)} : s)} : prev);
      flash(result.message);
    } catch (error: any) {
      setData(prev => prev ? {...prev, schedules: prev.schedules.map(s => s.id === scheduleId ? before : s)} : prev);
      flashErr(error.message);
    } finally { setAttendingScheduleId(null); }
  };

  // Delete Schedule Handler
  const handleDeleteSchedule = async (scheduleId: number) => {
    if (!confirm('이 일정을 삭제하시겠습니까?')) return;
    // Optimistic remove
    setData(prev => {
      if (!prev) return prev;
      return { ...prev, schedules: prev.schedules.filter(s => s.id !== scheduleId) };
    });
    flash('일정이 삭제되었습니다.');
    try {
      fetch(`/api/clubs/${clubId}/schedules/${scheduleId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch (err: any) {
      flashErr(err.message);
      loadClubData();
    }
  };

  const club = data?.club || { id: clubId, name: '', description: '', icon: '🌟', manager_names: '', member_count: 0 };
  const isManager = Boolean(data?.isManager);
  const posts = data?.posts || [];
  const polls = data?.polls || [];
  const schedules = data?.schedules || [];
  const managers = (club.manager_names || '').split(',').map(s => s.trim()).filter(Boolean);
  const isHost = isManager || user.role === 'head_admin' || user.role === 'server_admin';
  const canModerateComments = isHost || user.role === 'media_admin';
  // 실제 총무 명단에 있는 사람만 자기 권한을 위임할 수 있다(관리자 권한과 별개).
  const isRealManager = managerIds(club).includes(String(user.id));

  // 일정 입력 자동완성: 이 모영에서 최근에 쓴 장소·회비(최신순, 중복 제거).
  const recentValues = (field: 'location' | 'fee_info') => [...schedules]
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .map(s => String(s[field] || '').trim())
    .filter((v, i, list) => v && v !== '미정' && list.indexOf(v) === i)
    .slice(0, 8);

  // ?schedule= / ?post= 로 들어온 카드로 한 번 스크롤하고 잠깐 강조한다.
  useEffect(() => {
    if (!data) return;
    const [ref, prefix, setHighlight] = focusScheduleRef.current
      ? [focusScheduleRef, 'sched', setHighlightSchedId] as const
      : [focusPostRef, 'post', setHighlightPostId] as const;
    const target = ref.current;
    if (!target) return;
    const el = document.getElementById(`${prefix}-${target}`);
    if (!el) return;
    ref.current = null;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlight(Number(target));
    const timer = window.setTimeout(() => setHighlight(null), 2400);
    return () => window.clearTimeout(timer);
  }, [data]);

  // 피드를 불러오면 이번 방문 시각을 저장한다(화면에는 들어올 때의 기준을 계속 쓴다).
  const feedLoaded = Boolean(data);
  useEffect(() => {
    if (!feedLoaded) return;
    try {
      const map = JSON.parse(accountCache.getItem('dfmc_seen_cache') || '{}');
      map[clubId] = new Date().toISOString();
      accountCache.setItem('dfmc_seen_cache', JSON.stringify(map));
    } catch {}
  }, [feedLoaded, clubId]);
  const isNew = (createdAt?: string, authorId?: number) => Boolean(seenAtRef.current && createdAt && createdAt > seenAtRef.current
    && (authorId === undefined || Number(authorId) !== Number(user.id)));
  const newBadge = <span className="new-badge">새 글</span>;

  // 총무: 투표 결과를 글로 복사해 단체방 등에 붙여 넣는다.
  const copyPollResult = async (poll: ClubPollItem) => {
    const total = poll.total_votes || 0;
    const lines = (poll.options || []).map(opt => {
      const count = poll.option_counts?.[opt] || 0;
      return `- ${opt}: ${count}명${total ? ` (${Math.round(count / total * 100)}%)` : ''}`;
    });
    const text = [`[${club.name}] ${poll.title}`, `${isPollClosed(poll) ? '최종 결과' : '중간 결과'} · 총 ${total}명 참여`, ...lines].join('\n');
    if (await copyText(text)) flash('투표 결과를 복사했습니다.');
    else flashErr('복사하지 못했습니다.');
  };

  const copyPostLink = async (postId: number) => {
    const ok = await copyText(`${window.location.origin}/?club=${clubId}&post=${postId}`);
    if (ok) flash('글 링크를 복사했습니다.');
    else flashErr('복사하지 못했습니다.');
  };

  // 참석자 이름을 누르면 총무가 그 성도와 1:1 대화를 연다(본인·다른 총무 제외).
  const attendeeChip = (a: any, idx: number) => {
    const id = Number(a.user_id ?? a.userId);
    const name = a.user_name || a.userName;
    const cell = a.user_cell || a.cellName;
    const label = <>{name} {cell ? `(${cell})` : ''}{a.note ? <span className="attendee-note"> · {a.note}</span> : null}</>;
    const canMessage = onOpenMessages && isRealManager && Number.isFinite(id) && id !== Number(user.id) && !managerIds(club).includes(String(id));
    return canMessage ? (
      <button key={id || idx} type="button" className="chip chip-btn" style={{ fontSize: '11.5px', padding: '2px 8px' }}
        onClick={() => onOpenMessages!(clubId, { id, name, cell })} title={`${name}님에게 메시지`}>
        {label}
      </button>
    ) : (
      <span key={id || idx} className="chip" style={{ fontSize: '11.5px', padding: '2px 8px' }}>{label}</span>
    );
  };

  const isPollClosed = (p: ClubPollItem) => Boolean(p.is_closed || p.is_expired || (p.end_date && (parseMoyoungDate(p.end_date, true) ?? 0) <= now));

  const getScheduleTimestamp = (s: ClubScheduleItem) => scheduleTimes(s).startsAtMs ?? NaN;
  const isSchedulePast = (s: ClubScheduleItem) => (scheduleTimes(s).endsAtMs ?? 0) <= now;

  // 1. Pinned Notices / Posts (Always at the very top of the feed)
  const query = feedQuery.trim().toLowerCase();
  const hit = (...texts: unknown[]) => !query || texts.some(t => String(t ?? '').toLowerCase().includes(query));
  const postHit = (p: ClubPostItem) => hit(p.content, p.user_name);
  const pollHit = (p: ClubPollItem) => hit(p.title, (p as any).description, ...(p.options || []), p.creator_name);
  const schedHit = (s: ClubScheduleItem) => hit(s.title, s.location, s.event_date, s.creator_name);

  const pinnedPosts: ClubPostItem[] = (posts || [])
    .filter(postHit)
    .filter(p => p.is_pinned === 1)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  // 2. Ongoing/Active Polls (Sorted by imminent deadline)
  const activePolls: ClubPollItem[] = (polls || [])
    .filter(pollHit)
    .filter(p => !isPollClosed(p))
    .sort((a, b) => new Date(a.end_date).getTime() - new Date(b.end_date).getTime());
  // Closed or expired polls (Integrated into main feed stream)
  const closedPolls: ClubPollItem[] = (polls || []).filter(p => isPollClosed(p) && pollHit(p));

  // 3. Ongoing/Upcoming Schedules (Sorted by imminent date)
  const activeSchedules: ClubScheduleItem[] = (schedules || [])
    .filter(schedHit)
    .filter(s => !isSchedulePast(s))
    .sort((a, b) => getScheduleTimestamp(a) - getScheduleTimestamp(b));
  // Past schedules (Integrated into main feed stream)
  const pastSchedules: ClubScheduleItem[] = (schedules || []).filter(s => isSchedulePast(s) && schedHit(s));

  // 4. Combined Top Active Items (진행 중인 모임과 투표가 상단으로 가되, 마감/일정 임박한 것들이 위에 있게 정렬)
  type TopActiveItem =
    | { itemType: 'active_poll'; poll: ClubPollItem; targetTime: number }
    | { itemType: 'active_schedule'; schedule: ClubScheduleItem; targetTime: number };

  const topActiveItems: TopActiveItem[] = [
    ...activePolls.map(poll => ({
      itemType: 'active_poll' as const,
      poll,
      targetTime: new Date(poll.end_date).getTime() || (Date.now() + 7 * 24 * 60 * 60 * 1000)
    })),
    ...activeSchedules.map(schedule => ({
      itemType: 'active_schedule' as const,
      schedule,
      targetTime: getScheduleTimestamp(schedule) || (Date.now() + 7 * 24 * 60 * 60 * 1000)
    }))
  ].sort((a, b) => (a.itemType === 'active_schedule' ? 0 : 1) - (b.itemType === 'active_schedule' ? 0 : 1) || a.targetTime - b.targetTime);

  // 4. Regular (Unpinned) Posts (Chronological, newest first)
  const regularPosts: ClubPostItem[] = (posts || [])
    .filter(postHit)
    .filter(p => !p.is_pinned)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  // Unified Feed Timeline: Regular posts + Closed Polls + Past Schedules
  type FeedTimelineItem =
    | { itemType: 'post'; post: ClubPostItem; time: number }
    | { itemType: 'closed_poll'; poll: ClubPollItem; time: number }
    | { itemType: 'past_schedule'; schedule: ClubScheduleItem; time: number };

  const feedTimeline: FeedTimelineItem[] = [
    ...regularPosts.map(p => ({
      itemType: 'post' as const,
      post: p,
      time: new Date(p.created_at).getTime() || 0
    })),
    ...closedPolls.map(poll => ({
      itemType: 'closed_poll' as const,
      poll,
      time: new Date(poll.created_at || poll.end_date).getTime() || 0
    })),
    ...pastSchedules.map(sched => ({
      itemType: 'past_schedule' as const,
      schedule: sched,
      time: getScheduleTimestamp(sched) || new Date(sched.created_at).getTime() || 0
    }))
  ].sort((a, b) => b.time - a.time);

  // 10-item Pagination / Infinite Scroll for Feed Stream
  const visibleTimeline = data?.paginated ? feedTimeline : feedTimeline.slice(0, visibleFeedCount);
  const hasMoreFeed = data?.paginated ? !!data.nextCursor : visibleFeedCount < feedTimeline.length;

  const handleLoadMoreFeed = async () => {
    if (isLoadingMore || !hasMoreFeed) return;
    setIsLoadingMore(true);
    if (data?.paginated) {
      try {
        const res=await fetch('/api/clubs/'+clubId+'?cursor='+encodeURIComponent(data.nextCursor || ''),{headers:{Authorization:'Bearer '+token}});
        if(!res.ok) throw new Error('다음 글을 불러오지 못했습니다.');
        const page:ClubDetailData=await res.json();
        const merge=<T extends {id:number}>(a:T[],b:T[])=>[...new Map([...a,...b].map(item=>[item.id,item])).values()];
        setData(prev=>prev?{...prev,nextCursor:page.nextCursor,posts:merge(prev.posts,page.posts),polls:merge(prev.polls,page.polls),schedules:merge(prev.schedules,page.schedules)}:prev);
      } catch(err:any){flashErr(err.message);} finally{setIsLoadingMore(false);}
      return;
    }
    setTimeout(() => {
      setVisibleFeedCount(prev => prev + 10);
      setIsLoadingMore(false);
    }, 250);
  };

  useEffect(() => {
    if (!hasMoreFeed || isLoadingMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          handleLoadMoreFeed();
        }
      },
      { threshold: 0.1 }
    );

    const currentElem = loadMoreRef.current;
    if (currentElem) observer.observe(currentElem);

    return () => {
      if (currentElem) observer.unobserve(currentElem);
    };
  }, [hasMoreFeed, isLoadingMore, visibleFeedCount, feedTimeline.length]);

  if (loading && !data) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', height: '60vh', gap: '12px' }}>
        <RefreshCw size={32} className="animate-spin" style={{ color: 'var(--color-primary)' }} />
        <div style={{ color: 'var(--color-primary)', fontWeight: '700', fontSize: '14px' }}>
          모영 정보를 빠르게 불러오는 중...
        </div>
      </div>
    );
  }

  if (!data) return null;

  const formatThreadsTime = (timestamp: number) => {
    const diff = Math.max(0, Date.now() - timestamp);
    const mins = Math.floor(diff / (1000 * 60));
    if (mins < 1) return '방금 전';
    if (mins < 60) return `${mins}분 전`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}시간 전`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}일 전`;
    const d = new Date(timestamp);
    return `${d.getMonth() + 1}월 ${d.getDate()}일`;
  };

  const renderPostItem = (item: ClubPostItem, isLast: boolean) => {
    const isAuthor = item.user_id === user.id;
    const canEdit = isAuthor || user.role === 'head_admin' || user.role === 'server_admin';
    const canDelete = user.role === 'media_admin' || user.role === 'head_admin' || user.role === 'server_admin';
    const canPin = isHost;

              return (
                <article
                  key={item.id}
                  id={`post-${item.id}`}
                  className={highlightPostId === item.id ? 'flash-highlight' : undefined}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    padding: '14px 16px 12px',
                    borderBottom: isLast ? 'none' : '1px solid #f1f5f9',
                    position: 'relative',
                    background: item.is_pinned ? '#f0f7ff' : '#ffffff',
                    borderLeft: item.is_pinned ? '4.5px solid #2563eb' : '4.5px solid transparent',
                    boxShadow: item.is_pinned ? '0 2px 8px rgba(37, 99, 235, 0.08)' : 'none',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
                    {/* Left Column: Avatar */}
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0 }}>
                      <div style={{
                        width: '38px',
                        height: '38px',
                        borderRadius: '50%',
                        background: 'linear-gradient(135deg, #1e293b 0%, #334155 100%)',
                        color: 'white',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '14px',
                        fontWeight: '800',
                        boxShadow: '0 2px 4px rgba(0,0,0,0.1)'
                      }}>
                        {item.user_name.slice(0, 1)}
                      </div>
                    </div>

                    {/* Right Column: Author, Post content, Kebab Menu */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      {/* Header Row */}
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '2px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '14px', fontWeight: '800', color: '#0f172a' }}>
                            {item.user_name}
                          </span>
                          <span style={{ fontSize: '11px', color: '#64748b' }}>
                            {item.user_cell || '둔산제일교회'}
                          </span>
                          <span style={{ color: '#cbd5e1', fontSize: '11px' }}>·</span>
                          <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                            {formatThreadsTime(new Date(item.created_at).getTime())}
                          </span>
                          {isNew(item.created_at, item.user_id) && newBadge}
                          {item.is_pinned === 1 && (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
                              color: '#ffffff',
                              fontSize: '10.5px',
                              fontWeight: '800',
                              padding: '2px 7px',
                              borderRadius: '6px',
                              boxShadow: '0 1px 3px rgba(37, 99, 235, 0.3)'
                            }}>
                              <Pin size={10} />
                              <span>고정됨</span>
                            </span>
                          )}
                        </div>

                        {/* Kebab Action Menu (링크 복사는 모두에게) */}
                        {(

                          <div style={{ position: 'relative' }}>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveMenuId(activeMenuId === item.id ? null : item.id);
                              }}
                              style={{
                                background: 'none',
                                border: 'none',
                                color: '#94a3b8',
                                padding: '4px',
                                cursor: 'pointer',
                                borderRadius: '4px',
                                display: 'flex',
                                alignItems: 'center'
                              }}
                              title="더보기"
                            >
                              <MoreVertical size={16} />
                            </button>

                            {activeMenuId === item.id && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                style={{
                                  position: 'absolute',
                                  right: 0,
                                  top: '24px',
                                  background: '#ffffff',
                                  border: '1px solid #e2e8f0',
                                  borderRadius: '8px',
                                  boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
                                  padding: '4px',
                                  zIndex: 30,
                                  minWidth: '130px',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '2px'
                                }}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveMenuId(null);
                                    void copyPostLink(item.id);
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    padding: '7px 10px',
                                    fontSize: '12px',
                                    fontWeight: '600',
                                    color: '#334155',
                                    background: 'none',
                                    border: 'none',
                                    borderRadius: '6px',
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    width: '100%'
                                  }}
                                >
                                  <Link2 size={13} color="#64748b" />
                                  <span>링크 복사</span>
                                </button>

                                {canPin && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveMenuId(null);
                                      handleTogglePinPost(item.id);
                                    }}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '8px',
                                      padding: '7px 10px',
                                      fontSize: '12px',
                                      fontWeight: '700',
                                      color: item.is_pinned ? '#475569' : '#2563eb',
                                      background: 'none',
                                      border: 'none',
                                      borderRadius: '6px',
                                      cursor: 'pointer',
                                      textAlign: 'left',
                                      width: '100%'
                                    }}
                                  >
                                    {item.is_pinned ? (
                                      <>
                                        <PinOff size={13} color="#64748b" />
                                        <span>상단 고정 해제</span>
                                      </>
                                    ) : (
                                      <>
                                        <Pin size={13} color="#2563eb" />
                                        <span>피드 상단 고정</span>
                                      </>
                                    )}
                                  </button>
                                )}

                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveMenuId(null);
                                      if (editingPostId === item.id) {
                                        setEditingPostId(null);
                                      } else {
                                        handleStartEditPost(item);
                                      }
                                    }}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '8px',
                                      padding: '7px 10px',
                                      fontSize: '12px',
                                      fontWeight: '600',
                                      color: '#334155',
                                      background: 'none',
                                      border: 'none',
                                      borderRadius: '6px',
                                      cursor: 'pointer',
                                      textAlign: 'left',
                                      width: '100%'
                                    }}
                                  >
                                    <Edit3 size={13} color="#64748b" />
                                    <span>글 수정하기</span>
                                  </button>
                                )}

                                {canDelete && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveMenuId(null);
                                      handleDeletePost(item.id);
                                    }}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '8px',
                                      padding: '7px 10px',
                                      fontSize: '12px',
                                      fontWeight: '600',
                                      color: '#ef4444',
                                      background: 'none',
                                      border: 'none',
                                      borderRadius: '6px',
                                      cursor: 'pointer',
                                      textAlign: 'left',
                                      width: '100%'
                                    }}
                                  >
                                    <Trash2 size={13} color="#ef4444" />
                                    <span>삭제하기</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Content: Edit Mode or View Mode */}
                      {editingPostId === item.id ? (
                        <div style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px',
                          marginTop: '6px',
                          background: '#f8fafc',
                          border: '1.5px solid var(--color-primary)',
                          borderRadius: '10px',
                          padding: '10px 12px'
                        }}>
                          <textarea
                            className="form-input"
                            placeholder="글 내용 입력"
                            value={editingContent}
                            onChange={(e) => setEditingContent(e.target.value)}
                            rows={3}
                            style={{
                              fontSize: '13.5px',
                              padding: '8px',
                              resize: 'vertical',
                              background: '#ffffff',
                              borderRadius: '6px',
                              border: '1px solid #cbd5e1'
                            }}
                          />

                          {/* Edit Mode Image Preview & Replace */}
                          {(editingImageUrl) && (
                            <div style={{
                              position: 'relative',
                              display: 'inline-block',
                              maxWidth: '220px',
                              borderRadius: '8px',
                              overflow: 'hidden',
                              border: '1px solid #cbd5e1',
                              background: '#0f172a'
                            }}>
                              <img
                                src={editingImageUrl}
                                alt="수정 첨부 이미지"
                                style={{ width: '100%', maxHeight: '140px', objectFit: 'cover', display: 'block' }}
                              />
                              <button
                                type="button"
                                onClick={handleRemoveEditImage}
                                style={{
                                  position: 'absolute',
                                  top: '4px',
                                  right: '4px',
                                  width: '22px',
                                  height: '22px',
                                  borderRadius: '50%',
                                  background: 'rgba(0,0,0,0.7)',
                                  color: '#fff',
                                  border: 'none',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center'
                                }}
                                title="사진 삭제"
                              >
                                <X size={12} />
                              </button>
                            </div>
                          )}

                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>



                            <div style={{ display: 'flex', gap: '6px' }}>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingPostId(null);
                                  setEditingContent('');
                                  setEditingImageUrl('');


                                }}
                                className="btn btn-sm btn-secondary"
                                style={{ fontSize: '11.5px', padding: '4px 10px', borderRadius: '6px' }}
                                disabled={isUpdatingPost}
                              >
                                취소
                              </button>
                              <button
                                type="button"
                                onClick={() => handleUpdatePost(item.id)}
                                className="btn btn-sm btn-primary"
                                style={{ fontSize: '11.5px', padding: '4px 12px', borderRadius: '6px', fontWeight: '700' }}
                                disabled={isUpdatingPost || (!editingContent.trim() && !editingImageUrl.trim())}
                              >
                                {isUpdatingPost ? '저장 중...' : '수정 완료'}
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <>
                          {/* Post Text: Only render when non-empty */}
                          {item.content && item.content.trim() && (
                            <div style={{
                              fontSize: '14px',
                              color: '#1e293b',
                              lineHeight: '1.55',
                              whiteSpace: 'pre-line',
                              marginTop: '2px'
                            }}>
                              {item.content.startsWith('[공지]') && (
                                <span style={{
                                  background: '#eff6ff',
                                  color: '#1d4ed8',
                                  fontWeight: '800',
                                  fontSize: '11px',
                                  padding: '2px 6px',
                                  borderRadius: '4px',
                                  marginRight: '6px'
                                }}>
                                  공지
                                </span>
                              )}
                              {linkify(item.content.replace(/^[공지]\s*/, ''))}
                            </div>
                          )}

                          {/* Image Attachment (clickable for lightbox) */}
                          {item.image_url && (
                            <div style={{ marginTop: item.content && item.content.trim() ? '8px' : '2px', maxWidth: '440px' }}>
                              <img
                                src={item.image_url}
                                alt="첨부 사진"
                                onClick={() => setLightboxPhoto(item.image_url!)}
                                style={{
                                  maxWidth: '100%',
                                  maxHeight: '320px',
                                  objectFit: 'cover',
                                  borderRadius: '12px',
                                  cursor: 'pointer',
                                  border: '1px solid #e2e8f0',
                                  boxShadow: 'var(--shadow-sm)'
                                }}
                              />
                            </div>
                          )}
                        </>
                      )}

                      {/* Reactions & Comments Action Bar */}
                      <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '12px',
                        marginTop: '10px'
                      }}>
                        {/* Heart */}
                        <button
                          type="button"
                          onClick={() => handleToggleReaction('post', item.id, 'heart')}
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                            color: item.my_reactions?.includes('heart') ? '#ef4444' : '#64748b',
                            fontSize: '12px',
                            fontWeight: '600'
                          }}
                        >
                          <Heart
                            size={16}
                            color={item.my_reactions?.includes('heart') ? '#ef4444' : '#64748b'}
                            fill={item.my_reactions?.includes('heart') ? '#ef4444' : 'none'}
                          />
                          <span>{item.reactions?.heart || 0}</span>
                        </button>

                        {/* Comment Toggle */}
                        <button
                          type="button"
                          onClick={() => setOpenComments(prev => ({ ...prev, [item.id]: !prev[item.id] }))}
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                            color: openComments[item.id] ? 'var(--color-primary)' : '#64748b',
                            fontSize: '12px',
                            fontWeight: '600',
                            marginLeft: '4px'
                          }}
                        >
                          <MessageCircle size={16} />
                          <span>댓글 {(item.comments || []).length}</span>
                        </button>
                      </div>

                      {/* Comments & Replies Thread Section */}
                      {openComments[item.id] && (
                        <div style={{
                          marginTop: '10px',
                          paddingTop: '8px',
                          borderTop: '1px solid #f1f5f9',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px'
                        }}>
                          {/* Comments List */}
                          {(item.comments || [])
                            .filter(c => !c.parent_comment_id)
                            .map((parentComm) => {
                              const replies = (item.comments || []).filter(r => r.parent_comment_id === parentComm.id);
                              return (
                                <div key={parentComm.id} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                  {/* Parent Comment */}
                                  <div style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'flex-start',
                                    background: '#f8fafc',
                                    padding: '8px 10px',
                                    borderRadius: '8px'
                                  }}>
                                    <div>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <span style={{ fontSize: '12px', fontWeight: '800', color: '#1e293b' }}>
                                          {parentComm.user_name}
                                        </span>
                                        <span style={{ fontSize: '10.5px', color: '#64748b' }}>
                                          {parentComm.user_cell}
                                        </span>
                                        <span style={{ fontSize: '10px', color: '#94a3b8' }}>
                                          {formatThreadsTime(new Date(parentComm.created_at).getTime())}
                                        </span>
                                      </div>
                                      <div style={{ fontSize: '13px', color: '#334155', marginTop: '3px' }}>
                                        {linkify(parentComm.content)}
                                      </div>
                                    </div>

                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                      <button
                                        type="button"
                                        onClick={() => setReplyingToId(replyingToId === parentComm.id ? null : parentComm.id)}
                                        style={{ background: 'none', border: 'none', color: '#2563eb', fontSize: '11px', cursor: 'pointer', fontWeight: '700' }}
                                      >
                                        답글
                                      </button>
                                      {(parentComm.user_id === user.id || canModerateComments) && (
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteComment(parentComm.id)}
                                          style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '2px' }}
                                        >
                                          <Trash2 size={12} />
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  {/* Child Replies */}
                                  {replies.map((r) => (
                                    <div
                                      key={r.id}
                                      style={{
                                        marginLeft: '20px',
                                        display: 'flex',
                                        alignItems: 'flex-start',
                                        gap: '6px',
                                        background: '#f1f5f9',
                                        padding: '6px 10px',
                                        borderRadius: '8px'
                                      }}
                                    >
                                      <CornerDownRight size={12} color="#94a3b8" style={{ marginTop: '3px', flexShrink: 0 }} />
                                      <div style={{ flex: 1 }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                          <span style={{ fontSize: '11.5px', fontWeight: '800', color: '#1e293b' }}>
                                            {r.user_name}
                                          </span>
                                          <span style={{ fontSize: '10px', color: '#64748b' }}>{r.user_cell}</span>
                                          <span style={{ fontSize: '9.5px', color: '#94a3b8' }}>
                                            {formatThreadsTime(new Date(r.created_at).getTime())}
                                          </span>
                                        </div>
                                        <div style={{ fontSize: '12.5px', color: '#334155', marginTop: '2px' }}>
                                          {linkify(r.content)}
                                        </div>
                                      </div>
                                      {(r.user_id === user.id || canModerateComments) && (
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteComment(r.id)}
                                          style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '2px' }}
                                        >
                                          <Trash2 size={11} />
                                        </button>
                                      )}
                                    </div>
                                  ))}

                                  {/* Reply Input Box */}
                                  {replyingToId === parentComm.id && (
                                    <div style={{ marginLeft: '20px', display: 'flex', gap: '6px', marginTop: '2px' }}>
                                      <input
                                        type="text"
                                        className="form-input"
                                        placeholder={`${parentComm.user_name}님에게 답글 작성...`}
                                        value={replyInputs[parentComm.id] || ''}
                                        onChange={(e) => setReplyInputs(prev => ({ ...prev, [parentComm.id]: e.target.value }))}
                                        onKeyDown={(e) => { if (e.key === 'Enter') handleAddComment(item.id, parentComm.id); }}
                                        style={{ fontSize: '12px', padding: '5px 8px' }}
                                      />
                                      <button
                                        type="button"
                                        onClick={() => handleAddComment(item.id, parentComm.id)}
                                        className="btn btn-sm btn-primary"
                                        style={{ fontSize: '11.5px', padding: '4px 10px', borderRadius: '6px', fontWeight: '700' }}
                                      >
                                        등록
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}

                          {/* New Top-Level Comment Input */}
                          <div style={{ display: 'flex', gap: '6px', marginTop: '4px' }}>
                            <input
                              type="text"
                              className="form-input"
                              placeholder="댓글을 입력하세요..."
                              value={commentInputs[item.id] || ''}
                              onChange={(e) => setCommentInputs(prev => ({ ...prev, [item.id]: e.target.value }))}
                              onKeyDown={(e) => { if (e.key === 'Enter') handleAddComment(item.id); }}
                              style={{ fontSize: '12.5px', padding: '6px 10px', borderRadius: '8px' }}
                            />
                            <button
                              type="button"
                              onClick={() => handleAddComment(item.id)}
                              className="btn btn-sm btn-primary"
                              style={{ fontSize: '12px', padding: '5px 12px', borderRadius: '8px', fontWeight: '700' }}
                            >
                              <Send size={13} />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
  };

  // Render Poll Comments & Threaded Replies
  const renderPollCommentsSection = (poll: ClubPollItem) => {
    const comments = poll.comments || [];
    const isOpen = openPollComments[poll.id] ?? false;

    return (
      <div style={{ marginTop: '8px', borderTop: '1px solid #f1f5f9', paddingTop: '8px' }}>
        {/* Actions bar: Comment Toggle */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
          <button
            type="button"
            onClick={() => setOpenPollComments(prev => ({ ...prev, [poll.id]: !isOpen }))}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              color: isOpen ? '#6366f1' : '#64748b',
              fontSize: '12px',
              fontWeight: '700'
            }}
          >
            <MessageCircle size={14} />
            <span>댓글 {comments.length}개</span>
          </button>
        </div>

        {/* Comment Thread Content */}
        {isOpen && (
          <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {comments
              .filter(c => !c.parent_comment_id)
              .map((parentComm) => {
                const replies = comments.filter(r => r.parent_comment_id === parentComm.id);
                return (
                  <div key={parentComm.id} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      background: '#f8fafc',
                      padding: '8px 10px',
                      borderRadius: '8px'
                    }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span style={{ fontSize: '12px', fontWeight: '800', color: '#1e293b' }}>
                            {parentComm.user_name}
                          </span>
                          <span style={{ fontSize: '10.5px', color: '#64748b' }}>
                            {parentComm.user_cell}
                          </span>
                          <span style={{ fontSize: '10px', color: '#94a3b8' }}>
                            {formatThreadsTime(new Date(parentComm.created_at).getTime())}
                          </span>
                        </div>
                        <div style={{ fontSize: '13px', color: '#334155', marginTop: '3px' }}>
                          {linkify(parentComm.content)}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <button
                          type="button"
                          onClick={() => setReplyingToId(replyingToId === parentComm.id ? null : parentComm.id)}
                          style={{ background: 'none', border: 'none', color: '#6366f1', fontSize: '11px', cursor: 'pointer', fontWeight: '700' }}
                        >
                          답글
                        </button>
                        {(parentComm.user_id === user.id || canModerateComments) && (
                          <button
                            type="button"
                            onClick={() => handleDeleteComment(parentComm.id)}
                            style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '2px' }}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </div>

                    {replies.map((r) => (
                      <div
                        key={r.id}
                        style={{
                          marginLeft: '20px',
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: '6px',
                          background: '#f1f5f9',
                          padding: '6px 10px',
                          borderRadius: '8px'
                        }}
                      >
                        <CornerDownRight size={12} color="#94a3b8" style={{ marginTop: '3px', flexShrink: 0 }} />
                        <div style={{ flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span style={{ fontSize: '11.5px', fontWeight: '800', color: '#1e293b' }}>
                              {r.user_name}
                            </span>
                            <span style={{ fontSize: '10px', color: '#64748b' }}>{r.user_cell}</span>
                            <span style={{ fontSize: '9.5px', color: '#94a3b8' }}>
                              {formatThreadsTime(new Date(r.created_at).getTime())}
                            </span>
                          </div>
                          <div style={{ fontSize: '12.5px', color: '#334155', marginTop: '2px' }}>
                            {linkify(r.content)}
                          </div>
                        </div>
                        {(r.user_id === user.id || canModerateComments) && (
                          <button
                            type="button"
                            onClick={() => handleDeleteComment(r.id)}
                            style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '2px' }}
                          >
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    ))}

                    {replyingToId === parentComm.id && (
                      <div style={{ marginLeft: '20px', display: 'flex', gap: '6px', marginTop: '2px' }}>
                        <input
                          type="text"
                          className="form-input"
                          placeholder={`${parentComm.user_name}님에게 답글 작성...`}
                          value={replyInputs[parentComm.id] || ''}
                          onChange={(e) => setReplyInputs(prev => ({ ...prev, [parentComm.id]: e.target.value }))}
                          onKeyDown={(e) => { if (e.key === 'Enter') handleAddPollComment(poll.id, parentComm.id); }}
                          style={{ fontSize: '12px', padding: '5px 8px' }}
                        />
                        <button
                          type="button"
                          onClick={() => handleAddPollComment(poll.id, parentComm.id)}
                          className="btn btn-sm btn-primary"
                          style={{ fontSize: '11.5px', padding: '4px 10px', borderRadius: '6px', fontWeight: '700' }}
                        >
                          등록
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

            <div style={{ display: 'flex', gap: '6px', marginTop: '4px' }}>
              <input
                type="text"
                className="form-input"
                placeholder="투표에 댓글 남기기..."
                value={pollCommentInputs[poll.id] || ''}
                onChange={(e) => setPollCommentInputs(prev => ({ ...prev, [poll.id]: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') handleAddPollComment(poll.id); }}
                style={{ fontSize: '12.5px', padding: '6px 10px', borderRadius: '8px' }}
              />
              <button
                type="button"
                onClick={() => handleAddPollComment(poll.id)}
                className="btn btn-sm btn-primary"
                style={{ fontSize: '12px', padding: '5px 12px', borderRadius: '8px', fontWeight: '700' }}
              >
                <Send size={13} />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  // Render Closed Poll in Feed Stream
  const renderClosedPollCard = (poll: ClubPollItem, isLast: boolean) => {
    const totalVotes = poll.total_votes || 0;
    const canDelete = isHost;

    return (
      <article
        key={`poll-${poll.id}`}
        style={{
          display: 'flex',
          flexDirection: 'column',
          padding: '16px',
          borderBottom: isLast ? 'none' : '1px solid #f1f5f9',
          background: '#fafafa',
          position: 'relative',
          transition: 'all 0.15s ease'
        }}
      >
        <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
          {/* Left Column: Poll Icon Avatar */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0 }}>
            <div style={{
              width: '38px',
              height: '38px',
              borderRadius: '50%',
              background: 'linear-gradient(135deg, #64748b 0%, #475569 100%)',
              color: 'white',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 2px 4px rgba(0,0,0,0.1)'
            }}>
              <Vote size={18} />
            </div>
          </div>

          {/* Right Column */}
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* Header row */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '14px', fontWeight: '800', color: '#0f172a' }}>
                  {poll.creator_name}
                </span>
                <span style={{
                  background: '#e2e8f0',
                  color: '#475569',
                  fontSize: '10.5px',
                  fontWeight: '700',
                  padding: '2px 7px',
                  borderRadius: '6px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px'
                }}>
                  <Vote size={10} />
                  <span>마감된 투표</span>
                </span>
                <span style={{ color: '#cbd5e1', fontSize: '11px' }}>·</span>
                <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                  {formatThreadsTime(new Date(poll.created_at || poll.end_date).getTime())}
                </span>
              </div>

              {canDelete && (
                <button
                  type="button"
                  onClick={() => handleDeletePoll(poll.id)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#ef4444',
                    cursor: 'pointer',
                    padding: '4px',
                    borderRadius: '4px',
                    display: 'flex',
                    alignItems: 'center'
                  }}
                  title="투표 삭제 (총무/관리자)"
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>

            {/* Poll Title & Description */}
            <h3 style={{ fontSize: '15px', fontWeight: '800', color: '#1e293b', margin: '4px 0 2px' }}>
              {poll.title}
            </h3>
            {poll.description && (
              <p style={{ fontSize: '13px', color: '#64748b', margin: '0 0 10px', lineHeight: 1.45 }}>
                {linkify(poll.description)}
              </p>
            )}

            {/* Results Container */}
            <div style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '10px',
              padding: '12px',
              marginTop: '8px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px'
            }}>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingBottom: '6px',
                borderBottom: '1px solid #f1f5f9',
                fontSize: '11.5px',
                color: '#64748b',
                fontWeight: '700'
              }}>
                <span>📊 최종 투표 결과</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                  총 참여 성도: {totalVotes}명
                  {isHost && <button type="button" className="link-btn" style={{ fontSize: '11.5px', padding: 0 }} onClick={() => void copyPollResult(poll)}>결과 복사</button>}
                </span>
              </div>

              {poll.options.map((opt) => {
                const count = poll.option_counts?.[opt] || 0;
                const percent = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                const isMyConfirmedVote = poll.my_vote === opt;

                return (
                  <div
                    key={opt}
                    style={{
                      position: 'relative',
                      padding: '8px 12px',
                      borderRadius: '8px',
                      border: isMyConfirmedVote ? '1.5px solid #818cf8' : '1px solid #e2e8f0',
                      background: isMyConfirmedVote ? '#f5f3ff' : '#f8fafc',
                      overflow: 'hidden'
                    }}
                  >
                    {/* Percentage Fill Bar */}
                    <div style={{
                      position: 'absolute',
                      left: 0,
                      top: 0,
                      bottom: 0,
                      width: `${percent}%`,
                      background: isMyConfirmedVote ? 'rgba(99, 102, 241, 0.18)' : 'rgba(203, 213, 225, 0.5)',
                      zIndex: 1,
                      transition: 'width 0.3s ease'
                    }} />

                    {/* Text row */}
                    <div style={{
                      position: 'relative',
                      zIndex: 2,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontSize: '13px', fontWeight: isMyConfirmedVote ? '800' : '600', color: '#1e293b' }}>
                          {opt}
                        </span>
                        {isMyConfirmedVote && (
                          <span style={{
                            fontSize: '10px',
                            background: '#6366f1',
                            color: '#ffffff',
                            padding: '1px 5px',
                            borderRadius: '4px',
                            fontWeight: '800'
                          }}>
                            ✓ 내 투표
                          </span>
                        )}
                      </div>
                      <span style={{ fontSize: '12px', fontWeight: '700', color: '#475569' }}>
                        {percent}% ({count}명)
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Poll Comments Section */}
            {renderPollCommentsSection(poll)}
          </div>
        </div>
      </article>
    );
  };

  // Render Past Schedule in Feed Stream
  const renderPastScheduleCard = (sched: ClubScheduleItem, isLast: boolean) => {
    let attendees: any[] = [];
    try {
      attendees = Array.isArray(sched.attendees) ? sched.attendees : JSON.parse(sched.attendees || '[]');
    } catch {
      attendees = [];
    }
    const isAttending = attendees.some((a: any) => samePerson(a, user));
    const canDelete = isHost;

    return (
      <article
        key={`sched-${sched.id}`}
        id={`sched-${sched.id}`}
        className={highlightSchedId === sched.id ? 'flash-highlight' : undefined}
        style={{
          display: 'flex',
          flexDirection: 'column',
          padding: '16px',
          borderBottom: isLast ? 'none' : '1px solid #f1f5f9',
          background: '#fafafa',
          position: 'relative',
          transition: 'all 0.15s ease'
        }}
      >
        <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
          {/* Left Column: Schedule Icon Avatar */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0 }}>
            <div style={{
              width: '38px',
              height: '38px',
              borderRadius: '50%',
              background: 'linear-gradient(135deg, #475569 0%, #334155 100%)',
              color: 'white',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 2px 4px rgba(0,0,0,0.1)'
            }}>
              <Calendar size={18} />
            </div>
          </div>

          {/* Right Column */}
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* Header row */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '14px', fontWeight: '800', color: '#0f172a' }}>
                  {sched.creator_name || '모영'}
                </span>
                <span style={{
                  background: '#e2e8f0',
                  color: '#475569',
                  fontSize: '10.5px',
                  fontWeight: '700',
                  padding: '2px 7px',
                  borderRadius: '6px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px'
                }}>
                  <Calendar size={10} />
                  <span>지난 모임 일정</span>
                </span>
                <span style={{ color: '#cbd5e1', fontSize: '11px' }}>·</span>
                <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                  {sched.event_date}
                </span>
              </div>

              {canDelete && (
                <button
                  type="button"
                  onClick={() => handleDeleteSchedule(sched.id)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#ef4444',
                    cursor: 'pointer',
                    padding: '4px',
                    borderRadius: '4px',
                    display: 'flex',
                    alignItems: 'center'
                  }}
                  title="일정 삭제 (총무/관리자)"
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>

            {/* Schedule Title */}
            <h3 style={{ fontSize: '15px', fontWeight: '800', color: '#1e293b', margin: '4px 0 8px' }}>
              {sched.title}
            </h3>

            {/* Past Schedule Details Card */}
            <div style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '10px',
              padding: '12px',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px'
            }}>
              {/* Event details grid */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                gap: '8px',
                fontSize: '12px',
                color: '#334155'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Clock size={13} color="#64748b" />
                  <span style={{ fontWeight: '600' }}>{sched.event_date}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <MapPin size={13} color="#64748b" />
                  <span>{sched.location}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <DollarSign size={13} color="#64748b" />
                  <span>{sched.fee_info || '무료'}</span>
                </div>
              </div>

              {/* Attendees */}
              <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                  <span style={{ fontSize: '11.5px', fontWeight: '700', color: '#475569' }}>
                    참석자 ({attendees.length}{sched.max_attendees ? `/${sched.max_attendees}` : ''}명):
                  </span>
                  {isAttending && (
                    <span style={{
                      fontSize: '10.5px',
                      background: '#ecfdf5',
                      color: '#065f46',
                      padding: '1px 6px',
                      borderRadius: '4px',
                      fontWeight: '800',
                      border: '1px solid #a7f3d0'
                    }}>
                      ✓ 참석함
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                  {attendees.length > 0 ? (
                    attendees.map((a: any, idx: number) => (
                      <span
                        key={a.userId || idx}
                        style={{
                          background: '#f1f5f9',
                          color: '#334155',
                          fontSize: '11px',
                          padding: '2px 7px',
                          borderRadius: '10px',
                          fontWeight: '600',
                          border: '1px solid #e2e8f0'
                        }}
                      >
                        {a.user_name || a.userName} {(a.user_cell || a.cellName) ? `(${a.user_cell || a.cellName})` : ''}
                      </span>
                    ))
                  ) : (
                    <span style={{ fontSize: '11.5px', color: '#94a3b8' }}>
                      참석 인원이 기록되지 않았습니다.
                    </span>
                  )}
                </div>
              </div>

              {isHost && (
                <ScheduleActions sched={sched} clubId={clubId} clubName={club.name} attendees={attendees} isHost past
                  onToast={flash} onCopyToNext={() => openCopySchedule(sched)} />
              )}

              {/* Schedule Comments Section */}
              {renderScheduleCommentsSection(sched)}
            </div>
          </div>
        </div>
      </article>
    );
  };

  const renderScheduleCommentsSection = (sched: ClubScheduleItem) => {
    const comments = sched.comments || [];
    const isOpen = openScheduleComments[sched.id] ?? false;

    return (
      <div style={{ marginTop: '8px', borderTop: '1px solid #f1f5f9', paddingTop: '8px' }}>
        {/* Actions bar: Reactions + Comment Toggle */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => handleToggleReaction('schedule', sched.id, 'heart')}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                color: sched.my_reactions?.includes('heart') ? '#ef4444' : '#64748b',
                fontSize: '11.5px',
                fontWeight: '600'
              }}
            >
              <Heart
                size={14}
                color={sched.my_reactions?.includes('heart') ? '#ef4444' : '#64748b'}
                fill={sched.my_reactions?.includes('heart') ? '#ef4444' : 'none'}
              />
              <span>{sched.reactions?.heart || 0}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setOpenScheduleComments(prev => ({ ...prev, [sched.id]: !isOpen }))}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              color: isOpen ? '#2563eb' : '#64748b',
              fontSize: '12px',
              fontWeight: '700'
            }}
          >
            <MessageCircle size={14} />
            <span>댓글 {comments.length}개</span>
          </button>
        </div>

        {/* Comment Thread Content */}
        {isOpen && (
          <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {comments
              .filter(c => !c.parent_comment_id)
              .map((parentComm) => {
                const replies = comments.filter(r => r.parent_comment_id === parentComm.id);
                return (
                  <div key={parentComm.id} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      background: '#f8fafc',
                      padding: '8px 10px',
                      borderRadius: '8px'
                    }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span style={{ fontSize: '12px', fontWeight: '800', color: '#1e293b' }}>
                            {parentComm.user_name}
                          </span>
                          <span style={{ fontSize: '10.5px', color: '#64748b' }}>
                            {parentComm.user_cell}
                          </span>
                          <span style={{ fontSize: '10px', color: '#94a3b8' }}>
                            {formatThreadsTime(new Date(parentComm.created_at).getTime())}
                          </span>
                        </div>
                        <div style={{ fontSize: '13px', color: '#334155', marginTop: '3px' }}>
                          {linkify(parentComm.content)}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <button
                          type="button"
                          onClick={() => setReplyingToId(replyingToId === parentComm.id ? null : parentComm.id)}
                          style={{ background: 'none', border: 'none', color: '#2563eb', fontSize: '11px', cursor: 'pointer', fontWeight: '700' }}
                        >
                          답글
                        </button>
                        {(parentComm.user_id === user.id || canModerateComments) && (
                          <button
                            type="button"
                            onClick={() => handleDeleteComment(parentComm.id)}
                            style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '2px' }}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </div>

                    {replies.map((r) => (
                      <div
                        key={r.id}
                        style={{
                          marginLeft: '20px',
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: '6px',
                          background: '#f1f5f9',
                          padding: '6px 10px',
                          borderRadius: '8px'
                        }}
                      >
                        <CornerDownRight size={12} color="#94a3b8" style={{ marginTop: '3px', flexShrink: 0 }} />
                        <div style={{ flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span style={{ fontSize: '11.5px', fontWeight: '800', color: '#1e293b' }}>
                              {r.user_name}
                            </span>
                            <span style={{ fontSize: '10px', color: '#64748b' }}>{r.user_cell}</span>
                            <span style={{ fontSize: '9.5px', color: '#94a3b8' }}>
                              {formatThreadsTime(new Date(r.created_at).getTime())}
                            </span>
                          </div>
                          <div style={{ fontSize: '12.5px', color: '#334155', marginTop: '2px' }}>
                            {linkify(r.content)}
                          </div>
                        </div>
                        {(r.user_id === user.id || canModerateComments) && (
                          <button
                            type="button"
                            onClick={() => handleDeleteComment(r.id)}
                            style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '2px' }}
                          >
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    ))}

                    {replyingToId === parentComm.id && (
                      <div style={{ marginLeft: '20px', display: 'flex', gap: '6px', marginTop: '2px' }}>
                        <input
                          type="text"
                          className="form-input"
                          placeholder={`${parentComm.user_name}님에게 답글 작성...`}
                          value={replyInputs[parentComm.id] || ''}
                          onChange={(e) => setReplyInputs(prev => ({ ...prev, [parentComm.id]: e.target.value }))}
                          onKeyDown={(e) => { if (e.key === 'Enter') handleAddScheduleComment(sched.id, parentComm.id); }}
                          style={{ fontSize: '12px', padding: '5px 8px' }}
                        />
                        <button
                          type="button"
                          onClick={() => handleAddScheduleComment(sched.id, parentComm.id)}
                          className="btn btn-sm btn-primary"
                          style={{ fontSize: '11.5px', padding: '4px 10px', borderRadius: '6px', fontWeight: '700' }}
                        >
                          등록
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

            <div style={{ display: 'flex', gap: '6px', marginTop: '4px' }}>
              <input
                type="text"
                className="form-input"
                placeholder="모임에 댓글 남기기..."
                value={scheduleCommentInputs[sched.id] || ''}
                onChange={(e) => setScheduleCommentInputs(prev => ({ ...prev, [sched.id]: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') handleAddScheduleComment(sched.id); }}
                style={{ fontSize: '12.5px', padding: '6px 10px', borderRadius: '8px' }}
              />
              <button
                type="button"
                onClick={() => handleAddScheduleComment(sched.id)}
                className="btn btn-sm btn-primary"
                style={{ fontSize: '12px', padding: '5px 12px', borderRadius: '8px', fontWeight: '700' }}
              >
                <Send size={13} />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100%', width: '100%', background: '#ffffff' }}>
      {/* Full-screen loading overlay for posting, deleting, voting, attending */}
      {(isSubmittingPost || isDeleting) && (
        <div style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0, 0, 0, 0.4)',
          zIndex: 99999,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          color: 'white',
          backdropFilter: 'blur(3px)'
        }}>
          <Loader2 className="animate-spin" size={40} style={{ marginBottom: '16px' }} />
          <div style={{ fontSize: '16px', fontWeight: '800' }}>
            {isSubmittingPost ? '올리는 중...' :
             isDeleting ? '삭제 중입니다...' :
             isSubmittingVote !== null ? '투표 반영 중입니다...' :
             attendingScheduleId !== null ? '참석 처리 중입니다...' : '처리 중입니다...'}
          </div>
        </div>
      )}

      {/* Toast Feedback */}
      {actionMessage && <div className="toast">{actionMessage}</div>}

      {actionError && <div className="toast error">{actionError}</div>}

      {/* Top Header */}
      <div className="club-bar">
        <button type="button" className="icon-btn" onClick={onBackToLobby} title="홈으로" aria-label="뒤로">
          <ArrowLeft size={21} />
        </button>
        <div className="club-bar-icon">{club.icon}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <h1 className="club-bar-title">{club.name}</h1>
            {user.role === 'head_admin' && (
              <button
                type="button"
                className="icon-btn"
                style={{ width: 28, height: 28, borderRadius: 8 }}
                onClick={() => {
                  setEditName(club.name);
                  setShowEditModal(true);
                }}
                title="모영 이름 수정 (전체 관리자)"
              >
                <Edit3 size={14} />
              </button>
            )}
          </div>
          {managers.length > 0 && <div className="club-bar-sub">총무 {managers.join(', ')}</div>}
        </div>

        {/* 전체 관리자 및 서버 관리자 전용 누적 조회수 (일반 성도, 총무, 미디어 관리자에게는 일체 노출되지 않음) */}
        {(user.role === 'head_admin' || user.role === 'server_admin') && (
          <button type="button" className="pill-btn" onClick={() => setShowAnalyticsModal(true)} title="일별·주별·월별 접속 통계">
            <Eye size={13} />
            {(club.view_count || 0).toLocaleString()}
          </button>
        )}

        {/* 총무 인계 안건 (총무만) */}
        {isManager && (
          <button type="button" className="pill-btn" onClick={() => setShowHandoverModal(true)}>
            총무 안건
            {data?.handoverVotes?.length ? <span className="count-badge">{data.handoverVotes.length}</span> : null}
          </button>
        )}

        {/* 1:1 메시지: 총무는 문의함, 구성원은 총무에게 문의 */}
        {onOpenMessages && (isRealManager || managerIds(club).length > 0) && (
          <button type="button" className="pill-btn primary" onClick={() => onOpenMessages(clubId)}>
            <MessageCircle size={14} />
            {isRealManager ? '문의함' : '문의'}
          </button>
        )}
      </div>

      {/* Threads Stream Container */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', width: '100%', background: '#ffffff' }}>

        {/* 1. New Post Composer (Always at the very top of feed) */}
        {isHost && (
          <div style={{
            background: '#ffffff',
            borderBottom: '1px solid #f1f5f9',
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px'
          }}>
            <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
              <div style={{
                width: '38px',
                height: '38px',
                borderRadius: '50%',
                background: 'var(--color-primary-light)',
                color: 'var(--color-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '14px',
                fontWeight: '800',
                flexShrink: 0
              }}>
                {user.name.slice(0, 1)}
              </div>

              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                  <span style={{ fontSize: '13.5px', fontWeight: '800', color: 'var(--color-text-main)' }}>{user.name}</span>
                  <span style={{
                    background: '#0f172a',
                    color: '#ffffff',
                    fontSize: '10px',
                    fontWeight: '800',
                    padding: '1px 6px',
                    borderRadius: '10px',
                    letterSpacing: '0.2px'
                  }}>
                    {isManager ? '총무' : user.role === 'server_admin' ? '서버 관리자' : '전체 관리자'}
                  </span>
                </div>

                <textarea
                  rows={2}
                  className="form-input"
                  placeholder="새 글 쓰기 (공지, 모임 나눔)"
                  value={postContent}
                  onChange={(e) => setPostContent(e.target.value)}
                  style={{
                    resize: 'none',
                    fontSize: '13.5px',
                    border: 'none',
                    padding: '2px 0',
                    boxShadow: 'none',
                    background: 'transparent',
                    width: '100%'
                  }}
                />
              </div>
            </div>



            {/* Composer Controls: Photo + Modal popup triggers for Poll & Schedule */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderTop: '1px solid #f1f5f9',
              paddingTop: '10px',
              flexWrap: 'wrap',
              gap: '8px'
            }}>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                {/* Photo upload from Explorer */}


                {/* Create Poll Modal Trigger */}
                <button
                  type="button"
                  onClick={() => setShowPollModal(true)}
                  className="btn btn-sm"
                  style={{
                    fontSize: '11.5px',
                    padding: '5px 11px',
                    background: 'var(--color-card-subtle)',
                    color: 'var(--color-text-sub)',
                    border: 'none',
                    fontWeight: '700',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    borderRadius: '999px',
                    cursor: 'pointer'
                  }}
                >
                  <Vote size={13} />
                  <span>투표</span>
                </button>

                {/* Create Schedule Modal Trigger */}
                <button
                  type="button"
                  onClick={() => setShowSchedModal(true)}
                  className="btn btn-sm"
                  style={{
                    fontSize: '11.5px',
                    padding: '5px 11px',
                    background: 'var(--color-card-subtle)',
                    color: 'var(--color-text-sub)',
                    border: 'none',
                    fontWeight: '700',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    borderRadius: '999px',
                    cursor: 'pointer'
                  }}
                >
                  <Calendar size={13} />
                  <span>일정</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleCreatePost}
                disabled={isSubmittingPost || (!postContent.trim())}
                className="btn btn-sm btn-primary"
                style={{
                  padding: '5px 20px',
                  borderRadius: '20px',
                  fontWeight: '800',
                  fontSize: '12.5px'
                }}
              >
                {isSubmittingPost ? '올리는 중...' : '게시'}
              </button>
            </div>
          </div>
        )}

        {/* 피드 검색: 글이 많을 때만 */}
        {(posts.length + polls.length + schedules.length >= 6 || query) && (
          <div className="feed-search">
            <Search size={15} />
            <input type="search" value={feedQuery} onChange={e => setFeedQuery(e.target.value)} placeholder="글·일정·투표 검색" aria-label="피드 검색" />
            {query && <button type="button" className="icon-btn" onClick={() => setFeedQuery('')} aria-label="검색어 지우기"><X size={15} /></button>}
          </div>
        )}

        {/* 2. Pinned Notices & Posts */}
        {pinnedPosts.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
            {pinnedPosts.map((item, index) => renderPostItem(item, index === pinnedPosts.length - 1 && topActiveItems.length === 0))}
          </div>
        )}

        {/* 3. Combined Ongoing/Active Items (진행 중인 모임과 투표가 상단으로 가되, 마감/일정 임박한 것들이 위에 있게 정렬) */}
        {topActiveItems.length > 0 && (
          <div style={{ padding: '6px 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {topActiveItems.map((item) => {
              if (item.itemType === 'active_poll') {
                const poll = item.poll;
                const totalVotes = poll.total_votes || 0;
                const hasVoted = Boolean(poll.my_vote);
                const currentChoice = selectedVoteOption[poll.id] !== undefined ? selectedVoteOption[poll.id] : (poll.my_vote || '');

                return (
                  <div
                    key={`active-poll-${poll.id}`}
                    style={{
                      background: '#ffffff',
                      border: '1.5px solid #e0e7ff',
                      borderLeft: '5px solid #6366f1',
                      borderRadius: '12px',
                      padding: '14px 16px',
                      boxShadow: '0 3px 10px rgba(99, 102, 241, 0.08)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px'
                    }}
                  >
                    {/* Poll Header */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                          <span style={{
                            background: 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)',
                            color: '#ffffff',
                            fontSize: '11px',
                            fontWeight: '800',
                            padding: '2px 8px',
                            borderRadius: '6px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px'
                          }}>
                            <Vote size={12} />
                            <span>진행 중인 투표</span>
                          </span>
                          {isNew(poll.created_at) && newBadge}
                          <span style={{ fontSize: '11px', color: '#64748b' }}>
                            마감: {poll.end_date.replace('T', ' ')}
                          </span>
                        </div>
                        <h3 style={{ fontSize: '15.5px', fontWeight: '800', color: '#0f172a', margin: '2px 0 0' }}>
                          {poll.title}
                        </h3>
                        {poll.description && (
                          <p style={{ fontSize: '12.5px', color: '#475569', margin: '4px 0 0' }}>
                            {linkify(poll.description)}
                          </p>
                        )}
                      </div>

                      {isHost && (
                        <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                          <button
                            type="button"
                            onClick={() => handleClosePoll(poll.id)}
                            className="btn btn-sm btn-secondary"
                            style={{ fontSize: '11px', padding: '3px 8px', borderRadius: '6px', flexShrink: 0 }}
                          >
                            마감하기
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePoll(poll.id)}
                            style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '3px' }}
                            title="투표 삭제"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Poll Options List */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {poll.options.map((opt) => {
                        const count = poll.option_counts?.[opt] || 0;
                        const percent = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                        const isSelected = currentChoice === opt;
                        const isMyConfirmedVote = poll.my_vote === opt;

                        return (
                          <div
                            key={opt}
                            onClick={() => setSelectedVoteOption(prev => ({ ...prev, [poll.id]: opt }))}
                            style={{
                              position: 'relative',
                              padding: '10px 12px',
                              borderRadius: '8px',
                              border: isSelected ? '1.5px solid #6366f1' : '1px solid #e2e8f0',
                              background: isSelected ? '#f5f3ff' : '#f8fafc',
                              cursor: 'pointer',
                              overflow: 'hidden',
                              transition: 'all 0.15s ease'
                            }}
                          >
                            {/* Live Percentage Bar */}
                            <div style={{
                              position: 'absolute',
                              left: 0,
                              top: 0,
                              bottom: 0,
                              width: `${percent}%`,
                              background: isMyConfirmedVote ? 'rgba(99, 102, 241, 0.22)' : 'rgba(226, 232, 240, 0.7)',
                              zIndex: 1,
                              transition: 'width 0.3s ease'
                            }} />

                            {/* Content Row */}
                            <div style={{ position: 'relative', zIndex: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <div style={{
                                  width: '16px',
                                  height: '16px',
                                  borderRadius: '50%',
                                  border: isSelected ? '5px solid #6366f1' : '2px solid #cbd5e1',
                                  background: '#ffffff',
                                  boxSizing: 'border-box'
                                }} />
                                <span style={{ fontSize: '13px', fontWeight: isSelected ? '800' : '600', color: '#1e293b' }}>
                                  {opt}
                                </span>
                                {isMyConfirmedVote && (
                                  <span style={{ fontSize: '10px', background: '#6366f1', color: '#ffffff', padding: '1px 5px', borderRadius: '4px', fontWeight: '700' }}>
                                    내 투표
                                  </span>
                                )}
                              </div>
                              <span style={{ fontSize: '12px', fontWeight: '700', color: '#475569' }}>
                                {percent}% ({count}명)
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Vote Confirmation Footer */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '4px', borderTop: '1px solid #f1f5f9' }}>
                      <span style={{ fontSize: '11.5px', color: '#64748b' }}>
                        총 참여 성도: <strong>{totalVotes}명</strong> · {poll.creator_name} 개설
                        {isHost && <button type="button" className="link-btn" style={{ fontSize: '11.5px', padding: '0 0 0 6px' }} onClick={() => void copyPollResult(poll)}>결과 복사</button>}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleVoteSubmit(poll.id)}
                        disabled={isSubmittingVote === poll.id || !currentChoice || (hasVoted && currentChoice === poll.my_vote)}
                        className="btn btn-sm btn-primary"
                        style={{
                          padding: '5px 16px',
                          borderRadius: '20px',
                          fontSize: '12px',
                          fontWeight: '800',
                          background: 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)'
                        }}
                      >
                        {isSubmittingVote === poll.id ? '투표 중...' : hasVoted ? (currentChoice !== poll.my_vote ? '투표 변경 확인' : '투표 완료') : '투표 확인'}
                      </button>
                    </div>

                    {/* Poll Comments Section */}
                    {renderPollCommentsSection(poll)}
                  </div>
                );
              } else {
                const sched = item.schedule;
                let attendees: any[] = [];
                try {
                  attendees = Array.isArray(sched.attendees) ? sched.attendees : JSON.parse(sched.attendees || '[]');
                } catch {
                  attendees = [];
                }
                const isAttending = attendees.some((a: any) => 
                  samePerson(a, user)
                );
                // 정원이 차면 참석하지 않은 회원은 대기 신청으로 바뀐다. 서버도 초과 신청을 거부한다.
                const isFull = !isAttending && Boolean(sched.max_attendees) && attendees.length >= Number(sched.max_attendees);
                const dday = describeEventDate(sched.event_date)?.dday;

                return (
                  <div
                    key={`active-sched-${sched.id}`}
                    id={`sched-${sched.id}`}
                    className={highlightSchedId === sched.id ? 'flash-highlight' : undefined}
                    style={{
                      background: '#ffffff',
                      border: '1px solid var(--color-border)',
                      borderRadius: 'var(--radius-lg)',
                      padding: '16px',
                      boxShadow: 'var(--shadow-sm)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px'
                    }}
                  >
                    {/* Schedule Header */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                      <div>
                        <span style={{
                          background: 'var(--color-primary-light)',
                          color: 'var(--color-primary)',
                          fontSize: '11.5px',
                          fontWeight: '700',
                          padding: '3px 8px',
                          borderRadius: '6px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          marginBottom: '4px'
                        }}>
                          <Calendar size={12} />
                          <span>{dday === '오늘' ? '오늘 모임' : dday === '진행 중' ? '진행 중' : dday ? `다가오는 모임 · ${dday}` : '다가오는 모임'}</span>
                        </span>
                        {isNew(sched.created_at) && <span style={{ marginLeft: 6 }}>{newBadge}</span>}
                        <h3 style={{ fontSize: '16px', fontWeight: '700', color: 'var(--color-text-main)', margin: '4px 0 0', letterSpacing: '-0.02em' }}>
                          {sched.title}
                        </h3>
                      </div>

                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                        <button
                          type="button"
                          onClick={() => isFull ? handleToggleWaiting(sched.id) : handleToggleAttendance(sched.id)}
                          className={`attend-btn ${isAttending ? 'on' : isFull ? (sched.my_waitlist_position ? 'waiting' : 'wait') : ''}`}
                          style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                          disabled={attendingScheduleId === sched.id}
                          title={isFull ? (sched.my_waitlist_position ? '누르면 대기를 취소합니다' : '정원이 찼습니다. 대기하면 자리가 날 때 자동으로 참석 처리됩니다.') : undefined}
                        >
                          {attendingScheduleId === sched.id ? (
                            <>
                              <Loader2 size={14} className="spin animate-spin" />
                              <span>{isAttending ? '취소 중...' : '신청 중...'}</span>
                            </>
                          ) : isAttending ? (
                            '참석 취소'
                          ) : isFull ? (
                            sched.my_waitlist_position ? `대기 ${sched.my_waitlist_position}번 · 취소` : '대기 신청'
                          ) : (
                            '참석 신청'
                          )}
                        </button>

                        {isHost && (
                          <button
                            type="button"
                            onClick={() => openEditSchedule(sched)}
                            style={{ background: 'none', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer', padding: '4px' }}
                            title="일정 수정"
                          >
                            <Edit3 size={15} />
                          </button>
                        )}
                        {isHost && (
                          <button
                            type="button"
                            onClick={() => handleDeleteSchedule(sched.id)}
                            style={{ background: 'none', border: 'none', color: 'var(--color-text-light)', cursor: 'pointer', padding: '4px' }}
                            title="일정 삭제"
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Schedule Info Details */}
                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                      gap: '6px',
                      background: 'var(--color-card-subtle)',
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: '12.5px',
                      color: 'var(--color-text-sub)'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Clock size={13} color="var(--color-text-muted)" />
                        <span style={{ fontWeight: '600', color: 'var(--color-text-main)' }} title={sched.event_date}>{friendlyDate(sched)}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <MapPin size={13} color="var(--color-text-muted)" />
                        <span>{sched.location}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Wallet size={13} color="var(--color-text-muted)" />
                        <span>{sched.fee_info || '무료'}</span>
                      </div>
                    </div>

                    {/* Attendees List */}
                    <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '6px' }}>
                      <div style={{ fontSize: '11.5px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>
                        참석자 ({attendees.length}{sched.max_attendees ? `/${sched.max_attendees}` : ''}명):
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                        {attendees.length > 0 ? (
                          attendees.map(attendeeChip)
                        ) : (
                          <span style={{ fontSize: '11.5px', color: '#94a3b8' }}>
                            아직 참석자가 없습니다. 첫 번째로 참석을 신청해보세요!
                          </span>
                        )}
                      </div>
                      {isAttending && (noteEdit?.schedId === sched.id ? (
                        <form className="note-form" onSubmit={saveAttendNote}>
                          <input className="form-input" value={noteEdit.text} maxLength={40} autoFocus placeholder="예: 차량 2명 가능, 30분 늦어요"
                            onChange={e => setNoteEdit({ schedId: sched.id, text: e.target.value })} aria-label="참석 한마디" />
                          <button type="submit" className="mini-btn" disabled={noteSaving}>저장</button>
                          <button type="button" className="mini-btn" onClick={() => setNoteEdit(null)}>취소</button>
                        </form>
                      ) : (
                        <button type="button" className="link-btn" style={{ fontSize: '12px', padding: '6px 0 0' }}
                          onClick={() => setNoteEdit({ schedId: sched.id, text: attendees.find((a: any) => samePerson(a, user))?.note || '' })}>
                          {attendees.find((a: any) => samePerson(a, user))?.note ? '내 한마디 고치기' : '한마디 남기기(카풀, 늦음 등)'}
                        </button>
                      ))}
                      {Boolean(sched.waitlist?.length) && (
                        <div className="waitlist-line">
                          <b>대기 {sched.waitlist!.length}명</b> · {sched.waitlist!.map(w => w.user_name).join(', ')}
                        </div>
                      )}
                    </div>

                    <ScheduleActions
                      sched={sched}
                      clubId={clubId}
                      clubName={club.name}
                      attendees={attendees}
                      isHost={isHost}
                      onToast={flash}
                      onMessageAttendees={isRealManager ? () => { setAttendeeMsgSched(sched); setAttendeeMsgText(''); } : undefined}
                      onCopyToNext={() => openCopySchedule(sched)}
                    />

                    {/* Schedule Comments Section */}
                    {renderScheduleCommentsSection(sched)}
                  </div>
                );
              }
            })}
          </div>
        )}



        {/* 5. Threads Stream: List of Posts */}
        <div style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          background: '#ffffff'
        }}>
          {query && pinnedPosts.length === 0 && feedTimeline.length === 0 && topActiveItems.length === 0 ? (
            <div style={{ padding: '40px 20px', textAlign: 'center', color: 'var(--color-text-muted)', fontSize: '13px' }}>
              "{feedQuery.trim()}"에 맞는 글이 없습니다.{data?.paginated && data.nextCursor ? ' 아래로 더 불러오면 이전 글에서도 찾습니다.' : ''}
            </div>
          ) : !query && pinnedPosts.length === 0 && feedTimeline.length === 0 ? (
            <div style={{
              margin: 'auto',
              textAlign: 'center',
              padding: '60px 20px',
              color: 'var(--color-text-muted)',
              fontSize: '13px'
            }}>
              <div style={{ fontSize: '36px', marginBottom: '8px' }}>🧵</div>
              <div style={{ fontWeight: '800', color: 'var(--color-text-main)', fontSize: '15.5px' }}>
                #{club.name} 스레드 피드에 오신 것을 환영합니다!
              </div>
              <div style={{ marginTop: '4px', fontSize: '12.5px' }}>
                {isHost ? '위에서 첫 글을 남겨 보세요.' : '아직 글이 없습니다.'}
              </div>
            </div>
          ) : (
            visibleTimeline.map((item, index) => {
              const isLast = index === visibleTimeline.length - 1;
              if (item.itemType === 'post') {
                return renderPostItem(item.post, isLast);
              } else if (item.itemType === 'closed_poll') {
                return renderClosedPollCard(item.poll, isLast);
              } else if (item.itemType === 'past_schedule') {
                return renderPastScheduleCard(item.schedule, isLast);
              }
              return null;
            })
          )}

          {/* 10-Item Pagination: Load More Button & Infinite Scroll Sentinel */}
          {hasMoreFeed && (
            <div
              ref={loadMoreRef}
              style={{
                padding: '24px 16px 20px',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '8px',
                borderTop: '1px solid #f1f5f9',
                background: '#fafafa'
              }}
            >
              <button
                type="button"
                onClick={handleLoadMoreFeed}
                disabled={isLoadingMore}
                className="btn btn-secondary"
                style={{
                  padding: '9px 24px',
                  borderRadius: '30px',
                  fontSize: '13px',
                  fontWeight: '800',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  boxShadow: '0 2px 6px rgba(0,0,0,0.06)',
                  cursor: 'pointer',
                  border: '1.5px solid #cbd5e1',
                  background: '#ffffff',
                  color: '#334155'
                }}
              >
                {isLoadingMore ? (
                  <span>⏳ 이전 글 10개 불러오는 중...</span>
                ) : (
                  <>
                    <span>⬇</span>
                    <span>이전 글 10개 더보기</span>
                  </>
                )}
              </button>
              <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                스크롤을 내리면 자동으로 10개씩 이어집니다
              </span>
            </div>
          )}

          {/* Feed Completion Marker */}
          {!hasMoreFeed && feedTimeline.length > 0 && (
            <div style={{
              padding: '36px 16px 48px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '6px',
              color: '#94a3b8',
              fontSize: '12px',
              fontWeight: '600'
            }}>
              <div style={{ width: '36px', height: '1.5px', background: '#e2e8f0', marginBottom: '8px' }} />
              <span>둔산제일교회 {club.name} 스레드</span>
              <span style={{ fontSize: '11px', color: '#cbd5e1' }}>새 글을 모두 확인했습니다.</span>
            </div>
          )}
        </div>
      </div>

      {/* MODAL 1: CREATE POLL MODAL (Popup Modal) */}
      {showPollModal && (
        <div className="modal-overlay">
          <div className="modal-content animate-fade-in" style={{ maxWidth: '440px', padding: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: '800', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Vote size={18} color="#6366f1" />
                📊 신규 투표 개설
              </h3>
              <button onClick={() => setShowPollModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreatePoll} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label className="form-label">투표 제목</label>
                <input
                  type="text"
                  className="form-input"
                  value={pollTitle}
                  onChange={(e) => setPollTitle(e.target.value)}
                  placeholder="예: 이번 주 정기 모임 참석 여부 조사"
                  required
                />
              </div>

              <div>
                <label className="form-label">투표 설명 (선택)</label>
                <input
                  type="text"
                  className="form-input"
                  value={pollDesc}
                  onChange={(e) => setPollDesc(e.target.value)}
                  placeholder="예: 모임 장소 예약을 위한 사전 투표입니다"
                />
              </div>

              <div>
                <label className="form-label">선택지 목록 (최소 2개)</label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {pollOptions.map((opt, idx) => (
                    <div key={idx} style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <input
                        type="text"
                        className="form-input"
                        value={opt}
                        onChange={(e) => {
                          const updated = [...pollOptions];
                          updated[idx] = e.target.value;
                          setPollOptions(updated);
                        }}
                        placeholder={`선택지 ${idx + 1}`}
                        required
                        style={{ fontSize: '13px' }}
                      />
                      {pollOptions.length > 2 && (
                        <button
                          type="button"
                          onClick={() => setPollOptions(pollOptions.filter((_, i) => i !== idx))}
                          style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '4px' }}
                        >
                          <X size={16} />
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setPollOptions([...pollOptions, ''])}
                    className="btn btn-sm btn-secondary"
                    style={{ alignSelf: 'flex-start', fontSize: '11.5px', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}
                  >
                    <Plus size={13} />
                    선택지 추가
                  </button>
                </div>
              </div>

              <div>
                <label className="form-label">투표 마감 일시</label>
                <input
                  type="datetime-local"
                  className="form-input"
                  value={pollEndDate}
                  onChange={(e) => setPollEndDate(e.target.value)}
                  required
                  style={{ fontSize: '13px' }}
                />
              </div>

              <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '6px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowPollModal(false)}>
                  취소
                </button>
                <button type="submit" className="btn btn-primary" style={{ background: '#6366f1' }}>
                  투표 개설하기
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: CREATE SCHEDULE MODAL (Popup Modal) */}
      {showSchedModal && (
        <div className="modal-overlay">
          <div className="modal-content animate-fade-in" style={{ maxWidth: '420px', padding: '22px', maxHeight: '92vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ fontSize: '18px', fontWeight: '800', margin: 0, letterSpacing: '-0.02em' }}>
                {editingSchedId ? '모임 일정 수정' : '새 모임 일정'}
              </h3>
              <button type="button" className="icon-btn" onClick={closeScheduleModal} aria-label="닫기">
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleCreateSchedule} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label className="form-label">모임명</label>
                <input
                  type="text"
                  className="form-input"
                  value={schedTitle}
                  onChange={(e) => setSchedTitle(e.target.value)}
                  placeholder="예: 9월 정기 풋살 친선 경기"
                  required
                />
              </div>

              <div>
                <label className="form-label">모임 날짜</label>
                <input
                  type="date"
                  className="form-input"
                  value={schedDate}
                  onChange={(e) => setSchedDate(e.target.value)}
                  required
                />
                <div className="quick-chips">
                  {[['오늘', todayKst()], ['내일', addDays(todayKst(), 1)], ['이번 토요일', nextWeekday(6)], ['이번 주일', nextWeekday(0)],
                    ['다음 토요일', addDays(nextWeekday(6), 7)]].map(([label, value]) => (
                    <button key={label} type="button" className={`chip chip-btn ${schedDate === value ? 'primary' : ''}`} onClick={() => setSchedDate(value)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="form-label">모임 시간</label>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <input
                    type="time"
                    className="form-input"
                    value={schedStartTime}
                    onChange={(e) => setSchedStartTime(e.target.value)}
                    required
                  />
                  <span style={{ fontWeight: '600', color: 'var(--color-text-light)' }}>~</span>
                  <input
                    type="time"
                    className="form-input"
                    value={schedEndTime}
                    onChange={(e) => setSchedEndTime(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div>
                <label className="form-label">모임 장소</label>
                <input
                  type="text"
                  className="form-input"
                  value={schedLocation}
                  onChange={(e) => setSchedLocation(e.target.value)}
                  placeholder="예: 둔산 풋살파크 2구장"
                  list="sched-location-options"
                  required
                />
                <datalist id="sched-location-options">
                  {recentValues('location').map(v => <option key={v} value={v} />)}
                </datalist>
              </div>

              <div>
                <label className="form-label">회비 / 참가비</label>
                <input
                  type="text"
                  className="form-input"
                  value={schedFee}
                  onChange={(e) => setSchedFee(e.target.value)}
                  placeholder="예: 10,000원 (구장 대여비)"
                  list="sched-fee-options"
                />
                <datalist id="sched-fee-options">
                  {recentValues('fee_info').map(v => <option key={v} value={v} />)}
                </datalist>
              </div>

              <div>
                <label className="form-label">모집 인원</label>
                <input
                  type="number"
                  className="form-input"
                  value={schedMax}
                  onChange={(e) => setSchedMax(e.target.value)}
                  min={1}
                  max={1000}
                  placeholder="비우면 제한 없음"
                />
              </div>

              {!editingSchedId && (
                <div>
                  <label className="form-label">매주 반복</label>
                  <div className="quick-chips">
                    {[1, 2, 4, 8].map(n => (
                      <button key={n} type="button" className={`chip chip-btn ${schedRepeat === n ? 'primary' : ''}`} onClick={() => setSchedRepeat(n)} aria-pressed={schedRepeat === n}>
                        {n === 1 ? '한 번만' : `${n}주`}
                      </button>
                    ))}
                  </div>
                  {schedRepeat > 1 && schedDate && (
                    <div style={{ fontSize: '11.5px', color: 'var(--color-text-muted)', marginTop: '6px' }}>
                      {schedDate}부터 {addDays(schedDate, (schedRepeat - 1) * 7)}까지 매주 {schedRepeat}개를 만듭니다.
                    </div>
                  )}
                </div>
              )}

              <label className="check-row">
                <input type="checkbox" checked={schedNotify} onChange={(e) => setSchedNotify(e.target.checked)} />
                <span>카카오톡 채널로 {editingSchedId ? '변경 사항' : '새 모임'} 알리기</span>
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '8px', marginTop: '4px' }}>
                <button type="button" className="btn btn-secondary" onClick={closeScheduleModal}>
                  취소
                </button>
                <button type="submit" className="btn btn-primary">
                  {editingSchedId ? '수정 저장' : '일정 등록'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 총무: 참석자에게 메시지 */}
      {attendeeMsgSched && (
        <div className="modal-overlay" onClick={() => !attendeeMsgSending && setAttendeeMsgSched(null)}>
          <div className="modal-content animate-fade-in" style={{ maxWidth: '420px', padding: '22px' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <h3 style={{ fontSize: '18px', fontWeight: '800', margin: 0, letterSpacing: '-0.02em' }}>참석자에게 메시지</h3>
              <button type="button" className="icon-btn" onClick={() => setAttendeeMsgSched(null)} aria-label="닫기"><X size={20} /></button>
            </div>
            <p style={{ fontSize: '13px', color: 'var(--color-text-muted)', margin: '0 0 14px' }}>
              {attendeeMsgSched.title} 참석자에게 각각 1:1 메시지로 보냅니다. 카카오톡을 연결한 성도는 카카오톡으로도 받습니다.
            </p>
            <form onSubmit={sendAttendeeMessage} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div className="quick-chips" style={{ marginTop: 0 }}>
                {['장소가 바뀌었습니다. ', '시간이 바뀌었습니다. ', '준비물: ', '회비는 현장에서 받습니다.', '오늘 모임 잊지 마세요.'].map(t => (
                  <button key={t} type="button" className="chip chip-btn" onClick={() => setAttendeeMsgText(prev => prev + t)}>{t.trim()}</button>
                ))}
              </div>
              <textarea
                className="form-input"
                rows={4}
                maxLength={900}
                value={attendeeMsgText}
                onChange={(e) => setAttendeeMsgText(e.target.value)}
                placeholder="참석자에게 전할 내용을 입력하세요."
                autoFocus
                style={{ resize: 'vertical', minHeight: '96px' }}
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '8px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setAttendeeMsgSched(null)}>취소</button>
                <button type="submit" className="btn btn-primary" disabled={!attendeeMsgText.trim() || attendeeMsgSending}>
                  {attendeeMsgSending ? '보내는 중...' : '보내기'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: EDIT CLUB INFO (Head Admin only) */}
      {showEditModal && (
        <div className="modal-overlay">
          <div className="modal-content animate-fade-in" style={{ maxWidth: '420px', padding: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: '800', margin: 0 }}>
                ✏️ 모영 이름 및 아이콘 수정 (전체 관리자)
              </h3>
              <button onClick={() => setShowEditModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveClubInfo} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '70px 1fr', gap: '8px' }}>
                <div>
                  <label className="form-label">아이콘</label>
                  <select
                    className="form-select"
                    value={editIcon}
                    onChange={(e) => setEditIcon(e.target.value)}
                    style={{ fontSize: '18px', textAlign: 'center' }}
                  >
                    {['⚽', '🏸', '🎳', '📚', '🎸', '☕', '🏕️', '📸', '🏊', '🎾', '🏃', '🎨'].map(em => (
                      <option key={em} value={em}>{em}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="form-label">모영 이름</label>
                  <input
                    type="text"
                    className="form-input"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="예: 풋살 모영"
                    required
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '6px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowEditModal(false)}>
                  취소
                </button>
                <button type="submit" className="btn btn-primary">
                  이름 수정 저장
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Lightbox Preview */}
      {lightboxPhoto && (
        <div
          className="modal-overlay"
          onClick={() => setLightboxPhoto(null)}
          style={{ cursor: 'zoom-out' }}
        >
          <div style={{ maxWidth: '90vw', maxHeight: '90vh', position: 'relative' }}>
            <img
              src={lightboxPhoto}
              alt="사진 확대"
              style={{ maxWidth: '100%', maxHeight: '90vh', borderRadius: 'var(--radius-md)', objectFit: 'contain' }}
            />
          </div>
        </div>
      )}

      {/* MODAL 5: MANAGER HANDOVER & AGREEMENT MODAL (총무 자율 협의) */}
      {showHandoverModal && (
        <div className="modal-overlay">
          <div className="modal-content animate-fade-in" style={{ maxWidth: '480px', padding: '22px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <div>
                <h3 style={{ fontSize: '16px', fontWeight: '800', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Handshake size={18} color="var(--color-primary)" />
                  모영 총무 자율 위임 및 협의
                </h3>
                <p style={{ fontSize: '12px', color: 'var(--color-text-muted)', margin: '4px 0 0 0' }}>
                  모영 총무는 1~3명까지 유지 가능하며, 현직 총무 2명(1명이면 본인)의 찬성으로 반영됩니다.
                </p>
              </div>
              <button onClick={() => setShowHandoverModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            {/* Current Managers List */}
            <div style={{ background: 'var(--color-bg)', padding: '12px', borderRadius: '8px', marginBottom: '14px' }}>
              <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--color-text-muted)' }}>
                현재 총무 ({managers.length}/3명):
              </span>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' }}>
                {managers.map(m => (
                  <span
                    key={m}
                    style={{
                      background: '#eff6ff',
                      color: '#1d4ed8',
                      fontSize: '12px',
                      padding: '3px 8px',
                      borderRadius: '12px',
                      fontWeight: '700',
                      border: '1px solid #bfdbfe'
                    }}
                  >
                    👑 {m}
                  </span>
                ))}
              </div>
            </div>

            {/* Active Handover Proposals */}
            {data?.handoverVotes && data.handoverVotes.length > 0 && (
              <div style={{ marginBottom: '16px' }}>
                <h4 style={{ fontSize: '13px', fontWeight: '800', color: '#b45309', marginBottom: '8px' }}>
                  ⚡ 현재 진행 중인 총무 안건
                </h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {data.handoverVotes.map(vote => (
                    <div
                      key={vote.id}
                      style={{
                        background: '#fffbeb',
                        border: '1px solid #fef3c7',
                        borderRadius: '8px',
                        padding: '12px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '13px', fontWeight: '700', color: '#92400e' }}>
                          {vote.action_type === 'appoint' ? '총무 추가' : '👋 총무 해임'} : <strong>{vote.target_user_name}</strong>
                        </div>
                        <div style={{ fontSize: '11.5px', color: '#b45309', marginTop: '2px' }}>
                          발의: {vote.proposer_name} · 찬성 ({vote.agreed_user_ids.length}/{Math.min(2, managers.length)}명)
                        </div>
                      </div>

                      {isManager && (
                        <button
                          type="button"
                          onClick={() => handleAgreeHandover(vote.id)}
                          disabled={vote.has_agreed}
                          className={vote.has_agreed ? 'btn btn-sm btn-secondary' : 'btn btn-sm btn-primary'}
                          style={{ fontSize: '11.5px', padding: '5px 12px' }}
                        >
                          {vote.has_agreed ? '동의함' : '동의'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Propose New Action */}
            <form onSubmit={handleProposeHandover} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <h4 style={{ fontSize: '13px', fontWeight: '800', color: 'var(--color-text-main)', margin: '4px 0 0 0' }}>
                ➕ 새로운 총무 안건 발의
              </h4>

              {/* Action Type Select */}
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setHandoverActionType('appoint');
                    setHandoverTargetUserId(null);
                  }}
                  className={handoverActionType === 'appoint' ? 'btn btn-sm btn-primary' : 'btn btn-sm btn-secondary'}
                  style={{ flex: 1, padding: '7px' }}
                  disabled={managers.length >= 3}
                >
                  총무 추가 (최대 3명)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setHandoverActionType('dismiss');
                    setHandoverTargetUserId(null);
                  }}
                  className={handoverActionType === 'dismiss' ? 'btn btn-sm btn-danger' : 'btn btn-sm btn-secondary'}
                  style={{ flex: 1, padding: '7px' }}
                  disabled={managers.length <= 1}
                >
                  총무 해임 (최소 1명)
                </button>
                {isRealManager && (
                  <button
                    type="button"
                    onClick={() => {
                      setHandoverActionType('delegate');
                      setHandoverTargetUserId(null);
                    }}
                    className={handoverActionType === 'delegate' ? 'btn btn-sm btn-primary' : 'btn btn-sm btn-secondary'}
                    style={{ flex: 1, padding: '7px' }}
                  >
                    내 권한 위임
                  </button>
                )}
              </div>
              <p style={{ fontSize: '11.5px', color: '#64748b', margin: 0 }}>
                {handoverActionType === 'delegate'
                  ? '내 총무 자리를 선택한 성도에게 바로 넘깁니다. 다른 총무의 동의는 필요 없습니다.'
                  : `총무가 1명이면 바로 반영되고, 2명이면 2명 모두, 3명이면 2명이 동의해야 반영됩니다.`}
              </p>

              {/* Target Selection */}
              {handoverActionType !== 'dismiss' ? (
                <div>
                  <label className="form-label">{handoverActionType === 'delegate' ? '권한을 넘겨받을 성도 선택' : '교회 성도 검색 및 선택'}</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="성도 이름 또는 셀 검색..."
                    value={handoverSearch}
                    onChange={(e) => setHandoverSearch(e.target.value)}
                    style={{ marginBottom: '6px' }}
                  />
                  <div style={{
                    maxHeight: '140px',
                    overflowY: 'auto',
                    border: '1px solid var(--color-border)',
                    borderRadius: '6px',
                    padding: '4px'
                  }}>
                    {(data?.churchMembers || [])
                      .filter(m => !managerIds(club).includes(String(m.id)))
                      .filter(m => !handoverSearch || m.name.includes(handoverSearch) || m.cell_name.includes(handoverSearch))
                      .map(m => (
                        <div
                          key={m.id}
                          onClick={() => setHandoverTargetUserId(m.id)}
                          style={{
                            padding: '6px 10px',
                            cursor: 'pointer',
                            borderRadius: '4px',
                            background: handoverTargetUserId === m.id ? '#eff6ff' : 'transparent',
                            color: handoverTargetUserId === m.id ? '#1d4ed8' : 'var(--color-text-main)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: '12.5px'
                          }}
                        >
                          <span style={{ fontWeight: '700' }}>{m.name}</span>
                          <span style={{ color: '#64748b', fontSize: '11px' }}>{m.cell_name}</span>
                        </div>
                      ))}
                  </div>
                </div>
              ) : (
                <div>
                  <label className="form-label">해임할 총무 선택</label>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    {(data?.churchMembers || [])
                      .filter(m => managerIds(club).includes(String(m.id)))
                      .map(m => (
                        <div
                          key={m.id}
                          onClick={() => setHandoverTargetUserId(m.id)}
                          style={{
                            padding: '8px 10px',
                            cursor: 'pointer',
                            borderRadius: '6px',
                            border: '1px solid var(--color-border)',
                            background: handoverTargetUserId === m.id ? '#fef2f2' : 'transparent',
                            color: handoverTargetUserId === m.id ? '#dc2626' : 'var(--color-text-main)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: '12.5px'
                          }}
                        >
                          <span style={{ fontWeight: '700' }}>👑 {m.name}</span>
                          <span style={{ color: '#64748b', fontSize: '11px' }}>{m.cell_name}</span>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '8px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowHandoverModal(false)}>
                  닫기
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={!handoverTargetUserId || (handoverActionType === 'appoint' && managers.length >= 3) || (handoverActionType === 'dismiss' && managers.length <= 1)}
                >
                  {handoverActionType === 'delegate' ? '권한 위임하기' : '안건 올리기'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Club View Analytics Modal (Head Admin & Server Admin Only) */}
      {showAnalyticsModal && (
        <ClubAnalyticsModal
          initialClubId={clubId}
          onClose={() => setShowAnalyticsModal(false)}
        />
      )}
    </div>
  );
};
