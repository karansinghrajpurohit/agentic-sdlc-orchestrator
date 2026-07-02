/**
 * IUrlService: contract for URL shortening business logic (DIP).
 */

import { CreateUrlRequest, CreateUrlResponse, Url } from '../models/Url';

export interface IUrlService {
  shorten(request: CreateUrlRequest): CreateUrlResponse;
  resolve(code: string): Url;
  deactivate(shortCode: string): void;
}
