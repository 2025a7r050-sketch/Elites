import type { Request, Response } from 'express';
import { getValidatedBody } from '../../middleware/validate';
import { UnauthorizedError } from '../../utils/errors';
import type { PresignMediaInput } from './media.schema';
import { mediaService } from './media.service';

export const mediaController = {
  async presign(req: Request, res: Response): Promise<void> {
    if (!req.user) {
      throw new UnauthorizedError();
    }

    const input = getValidatedBody<PresignMediaInput>(req);
    const result = await mediaService.createPresignedUpload(req.user.id, input);

    res.status(200).json({
      success: true,
      data: result,
    });
  },
};
