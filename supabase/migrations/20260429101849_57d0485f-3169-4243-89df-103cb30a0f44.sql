ALTER TABLE public.volunteer_assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can manage volunteer assignments"
ON public.volunteer_assignments
FOR ALL
USING (public.has_role(auth.uid(), 'admin'))
WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Volunteers can create own assignments"
ON public.volunteer_assignments
FOR INSERT
WITH CHECK (auth.uid() = volunteer_id);