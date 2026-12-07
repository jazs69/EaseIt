/**
 * Guest data requests (SE-05). POST throughout, so an email or phone is never
 * in a URL, a proxy log or browser history.
 *
 * `SessionAuthGuard` only, like every `:hotelId` route: the grant and the
 * permission are checked per property in the service (section 3.2).
 */

import { Body, Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  privacyEraseSchema,
  privacySubjectSchema,
  type GuestDataExport,
  type PrivacyEraseCommand,
  type PrivacyEraseResult,
  type PrivacyLookup,
  type PrivacySubject,
} from '@repo/types';
import type { FastifyRequest } from 'fastify';

import type { AuthenticatedRequest } from '../../common/auth/authenticated-user.js';
import { SessionAuthGuard } from '../../common/auth/session-auth.guard.js';
import { UnauthenticatedError } from '../../common/errors/domain-error.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { PrivacyService } from './privacy.service.js';

@ApiTags('guest data requests')
@ApiBearerAuth('access-token')
@Controller('properties')
@UseGuards(SessionAuthGuard)
export class PrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @Post(':hotelId/guest-data/lookup')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Everything held about a person, found by email and/or phone (requires data:export)',
    description: 'Each booking says whether it can be erased yet, and why not.',
  })
  @ApiForbiddenResponse({ description: 'No data:export here.' })
  @ApiNotFoundResponse({ description: 'No such property for this caller.' })
  lookup(
    @Req() request: FastifyRequest,
    @Param('hotelId') hotelId: string,
    @Body(new ZodValidationPipe(privacySubjectSchema)) body: PrivacySubject,
  ): Promise<PrivacyLookup> {
    return this.privacy.lookup(this.userId(request), hotelId, body);
  }

  @Post(':hotelId/guest-data/export')
  @HttpCode(200)
  @ApiOperation({
    summary: "A copy of a person's data, to give them (requires data:export; audited)",
  })
  export(
    @Req() request: FastifyRequest,
    @Param('hotelId') hotelId: string,
    @Body(new ZodValidationPipe(privacySubjectSchema)) body: PrivacySubject,
  ): Promise<GuestDataExport> {
    return this.privacy.export(this.userId(request), hotelId, body);
  }

  @Post(':hotelId/guest-data/erase')
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Erase a person's details from the chosen bookings and profiles (requires guest_data:erase)",
    description:
      'Irreversible. Every chosen id is re-checked against the person under lock; nothing is erased ' +
      'if any is not theirs or cannot be erased yet. Invoices are retained (tax law).',
  })
  @ApiConflictResponse({ description: 'A chosen booking is still live, or is not this person’s.' })
  erase(
    @Req() request: FastifyRequest,
    @Param('hotelId') hotelId: string,
    @Body(new ZodValidationPipe(privacyEraseSchema)) body: PrivacyEraseCommand,
  ): Promise<PrivacyEraseResult> {
    return this.privacy.erase(this.userId(request), hotelId, body);
  }

  private userId(request: FastifyRequest): string {
    const user = (request as unknown as AuthenticatedRequest).user;
    if (user === undefined) throw new UnauthenticatedError();
    return user.userId;
  }
}
