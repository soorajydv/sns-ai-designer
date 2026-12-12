import type { NextFunction, Request, Response } from 'express';
import { getCustomerId, getIdentity, getRouteParam, isReviewer } from './garmentDesign.helpers';
import { garmentDesignService } from './garmentDesign.service';
import { componentUpdateSchema, createDesignSchema } from './garmentDesign.validation';

const scopeFor = (req: Request) => {
  const identity = getIdentity(req);
  return {
    organizationId: identity.organizationId,
    userId: identity.userId,
    customerId: getCustomerId(identity),
    role: identity.role,
  };
};
const notFound = (res: Response) =>
  res.status(404).json({ error: { code: 'DESIGN_NOT_FOUND', message: 'Design not found.' } });

export const createDesign = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = createDesignSchema.parse(req.body);
    res.status(201).json({ data: await garmentDesignService.create(scopeFor(req), input) });
  } catch (error) {
    next(error);
  }
};
export const listDesigns = async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ data: await garmentDesignService.list(scopeFor(req)) });
  } catch (error) {
    next(error);
  }
};
export const getDesign = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const design = await garmentDesignService.get(scopeFor(req), getRouteParam(req, 'id'));
    return design ? res.json({ data: design }) : notFound(res);
  } catch (error) {
    next(error);
  }
};

export const downloadOutput = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const type = getRouteParam(req, 'type');
    if (type !== 'psd' && type !== 'preview') {
      return res.status(400).json({
        error: { code: 'INVALID_FILE_TYPE', message: 'Request a PSD or preview PNG.' },
      });
    }
    const file = await garmentDesignService.getOutputFile(
      scopeFor(req),
      getRouteParam(req, 'id'),
      type,
    );
    if (!file) {
      return res.status(404).json({
        error: { code: 'OUTPUT_NOT_READY', message: 'The requested output is not ready.' },
      });
    }
    return res.download(file.path, file.downloadName, (error) => {
      if (error) next(error);
    });
  } catch (error) {
    next(error);
  }
};
export const uploadImage = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.file)
      return res
        .status(400)
        .json({ error: { code: 'IMAGE_REQUIRED', message: 'Choose an image to upload.' } });
    const design = await garmentDesignService.addAsset(scopeFor(req), getRouteParam(req, 'id'), {
      originalName: req.file.originalname,
      storageName: req.file.filename,
      mimeType: req.file.mimetype,
      size: req.file.size,
    });
    return design ? res.status(201).json({ data: design }) : notFound(res);
  } catch (error) {
    next(error);
  }
};
export const startProcessing = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const design = await garmentDesignService.queueProcessing(
      scopeFor(req),
      getRouteParam(req, 'id'),
    );
    return design
      ? res.status(202).json({
          data: design,
          message: 'Job added to the Redis queue. The worker will report progress.',
        })
      : notFound(res);
  } catch (error) {
    next(error);
  }
};
export const updateComponents = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const identity = getIdentity(req);
    if (!isReviewer(identity.role))
      return res
        .status(403)
        .json({ error: { code: 'FORBIDDEN', message: 'Reviewer access required.' } });
    const { components } = componentUpdateSchema.parse(req.body);
    const design = await garmentDesignService.updateComponents(
      scopeFor(req),
      getRouteParam(req, 'id'),
      components,
    );
    return design ? res.json({ data: design }) : notFound(res);
  } catch (error) {
    next(error);
  }
};
