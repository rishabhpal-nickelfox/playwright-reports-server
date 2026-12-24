import { useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import useQuery from '../hooks/useQuery';
import { authHeaders } from '../lib/auth';
import { invalidateCache } from '../lib/query-cache';
import { buildUrl, withBase } from '../lib/url';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './ui/dialog';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Spinner } from './ui/spinner';

interface UploadReportButtonProps {
  onUploadedReport?: () => void;
  label?: string;
}

export default function UploadReportButton({
  onUploadedReport,
  label = 'Upload Report',
}: Readonly<UploadReportButtonProps>) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  const {
    data: reportProjects,
    error: reportProjectsError,
    isLoading: isReportProjectsLoading,
  } = useQuery<string[]>(buildUrl('/api/report/projects'));

  const [files, setFiles] = useState<File[]>([]);
  const [project, setProject] = useState('');
  const [title, setTitle] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleUpload = async () => {
    if (files.length === 0) {
      toast.error('Please select a file to upload');
      return;
    }
    const isJUnit = files.every((file) => /\.xml$/i.test(file.name));
    if (!isJUnit && files.length > 1) {
      toast.error('Choose one ZIP file, or one or more JUnit XML files');
      return;
    }

    setIsUploading(true);

    try {
      const formData = new FormData();

      const metadata: Record<string, string> = {};
      if (project) metadata.project = project;
      if (title) metadata.title = title;

      formData.append('metadata', JSON.stringify(metadata));
      for (const file of files) formData.append('report', file);

      const endpoint = isJUnit ? '/api/report/upload/junit' : '/api/report/upload';
      const response = await fetch(withBase(endpoint), {
        method: 'POST',
        credentials: 'include',
        body: formData,
        headers: authHeaders(),
      });

      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error(`Upload failed: ${body?.error ?? response.statusText}`);
        return;
      }

      const uploadedReport = await response.json();
      const reportId = uploadedReport.reportId;

      invalidateCache(queryClient, {
        queryKeys: ['/api/info'],
        predicate: '/api/report',
      });
      toast.success(`Report uploaded: ${reportId}`);
      setOpen(false);
      setFiles([]);
      setProject('');
      setTitle('');
      onUploadedReport?.();
    } catch (error) {
      toast.error(`Upload failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) {
      setFiles([...e.target.files]);
    }
  };

  const handleFileButtonClick = () => {
    fileInputRef.current?.click();
  };

  const handleClose = () => {
    setFiles([]);
    setProject('');
    setTitle('');
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          {isUploading && <Spinner className="mr-2 h-4 w-4" />}
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Upload Report</DialogTitle>
          <DialogDescription>
            Upload a Playwright report as a ZIP file, or the JUnit XML files of one test run
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="report-file-input">Report file</Label>
            <Button
              type="button"
              variant="outline"
              className="w-full justify-start"
              onClick={handleFileButtonClick}
            >
              <Upload className="mr-2 h-4 w-4" />
              {files.length > 1
                ? `${files.length} files selected`
                : (files[0]?.name ?? 'Choose ZIP or XML files')}
            </Button>
            <input
              ref={fileInputRef}
              accept=".zip,.xml"
              multiple
              className="hidden"
              id="report-file-input"
              type="file"
              onChange={handleFileChange}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="project">Project (optional)</Label>
            <Input
              id="project"
              list="projects-list"
              placeholder="Enter project name"
              value={project}
              onChange={(e) => setProject(e.target.value)}
              disabled={isUploading || isReportProjectsLoading}
            />
            {reportProjectsError && (
              <p className="text-sm text-destructive">{reportProjectsError.message}</p>
            )}
            <datalist id="projects-list">
              {reportProjects?.map((proj) => (
                <option key={proj} value={proj} />
              ))}
            </datalist>
          </div>

          <div className="space-y-2">
            <Label htmlFor="title">Title (optional)</Label>
            <Input
              id="title"
              placeholder="Enter report title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={isUploading}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={handleClose} disabled={isUploading}>
            Cancel
          </Button>
          <Button disabled={files.length === 0 || isUploading} onClick={handleUpload}>
            {isUploading && <Spinner className="mr-2 h-4 w-4" />}
            Upload
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
