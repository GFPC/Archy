/** Операции API RealWorld (Conduit) и прецеденты, собранные по спецификации. */
export interface SpecOp { id: string; method: string; path: string }

export const SPEC_OPS: SpecOp[] = [
  { id: 'login', method: 'POST', path: '/users/login' },
  { id: 'register', method: 'POST', path: '/users' },
  { id: 'current', method: 'GET', path: '/user' },
  { id: 'update_user', method: 'PUT', path: '/user' },
  { id: 'profile', method: 'GET', path: '/profiles/{username}' },
  { id: 'follow', method: 'POST', path: '/profiles/{username}/follow' },
  { id: 'unfollow', method: 'DELETE', path: '/profiles/{username}/follow' },
  { id: 'list_articles', method: 'GET', path: '/articles' },
  { id: 'feed', method: 'GET', path: '/articles/feed' },
  { id: 'get_article', method: 'GET', path: '/articles/{slug}' },
  { id: 'create_article', method: 'POST', path: '/articles' },
  { id: 'update_article', method: 'PUT', path: '/articles/{slug}' },
  { id: 'delete_article', method: 'DELETE', path: '/articles/{slug}' },
  { id: 'list_comments', method: 'GET', path: '/articles/{slug}/comments' },
  { id: 'add_comment', method: 'POST', path: '/articles/{slug}/comments' },
  { id: 'delete_comment', method: 'DELETE', path: '/articles/{slug}/comments/{id}' },
  { id: 'favorite', method: 'POST', path: '/articles/{slug}/favorite' },
  { id: 'unfavorite', method: 'DELETE', path: '/articles/{slug}/favorite' },
  { id: 'tags', method: 'GET', path: '/tags' },
];
